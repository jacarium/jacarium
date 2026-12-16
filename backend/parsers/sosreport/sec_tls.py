"""Security > Web Server TLS of a sosreport: the TLS that the host's web servers and proxies offer, outside SSH
(checks T1-T3).

Read, per server whose configuration sos copies (sos/report/plugins/apache.py, nginx.py, haproxy.py):

    httpd     etc/httpd/conf/httpd.conf with the files it includes (conf.modules.d/*.conf, conf.d/*.conf - mod_ssl's
              ssl.conf among them), on Debian etc/apache2/apache2.conf with mods-enabled, conf-enabled and
              sites-enabled. A TLS server is a <VirtualHost> with SSLEngine on; a setting it does not make is the
              main server's.
    nginx     sos_commands/nginx/nginx_-T when sos captured it (every file nginx loaded, in one output), else
              etc/nginx/nginx.conf with the files it includes (conf.d, default.d, sites-enabled ...). A TLS server is
              a server block of http or stream that listens with ssl (or quic, or the old "ssl on"); a setting it
              does not make is the http block's.
    HAProxy   etc/haproxy/haproxy.cfg (the copy of an OpenStack container first) and conf.d. A TLS server is a bind
              line with ssl; an option it does not give is ssl-default-bind-options' / ssl-default-bind-ciphers'.

A setting that is not made is not a violation: on RHEL 8 and later the packages leave it to the system crypto policy
(mod_ssl's ssl.conf ships SSLCipherSuite PROFILE=SYSTEM and no SSLProtocol, and its mod_ssl then takes OpenSSL's
versions; RHEL 9's nginx sets no minimum version when ssl_protocols is absent; haproxy.cfg ships
ssl-default-bind-ciphers PROFILE=SYSTEM) - the note says so and names S8, the check of that policy. Whether a server
is installed at all is the package list's answer: none of the three installed is "not applicable", one installed
whose configuration is not in the report is "not in this sosreport".

Private keys: sos's httpd plugin copies .conf files only, but its nginx plugin copies all of /etc/nginx and the
Debian apache plugin all of /etc/apache2 - a key kept there is in the report. No file is read as configuration
unless the configuration includes it, and never one that is named or begins like a key or a certificate. No check
looks for such a key: nothing here opens one.

Not judged: squid, postfix and dovecot (sos copies their settings too; a mail server's opportunistic TLS is judged
differently, and squid seldom ends TLS), certificates (their expiry and key size: sos leaves /etc/pki out, and a
certificate under /etc/nginx is not parsed), HSTS, session tickets, OCSP stapling, the proxy side of each server."""
import fnmatch
import glob
import os
import re

from . import _seccheck as sc
from .sec_ssh import crypto_policy
from parsers import reportfs

SUB = 'sec_tls'
PAGE = sc.checks_page(SUB, 'Web Server TLS checks')
SERVERS = ('httpd', 'nginx', 'haproxy')
LABEL = {'httpd': 'httpd', 'nginx': 'nginx', 'haproxy': 'HAProxy'}
PLUGIN = {'httpd': 'apache', 'nginx': 'nginx', 'haproxy': 'haproxy'}
# (the directory, the main file, what to read when the main file is not there) of each httpd layout
HTTPD_LAYOUTS = (('etc/httpd', 'conf/httpd.conf', ('conf.modules.d/*.conf', 'conf.d/*.conf')),
                 ('etc/apache2', 'apache2.conf', ('mods-enabled/*.conf', 'conf-enabled/*.conf', 'sites-enabled/*.conf')))
NGINX_T = 'sos_commands/nginx/nginx_-T'
NGINX_V = 'sos_commands/nginx/nginx_-V'
NGINX_CONF = 'etc/nginx/nginx.conf'
HAPROXY_CFG = ('var/lib/config-data/puppet-generated/haproxy/etc/haproxy/haproxy.cfg', 'etc/haproxy/haproxy.cfg')
LOOKED = {'httpd': ['etc/httpd/conf/httpd.conf', 'etc/httpd/conf.d/*.conf', 'etc/apache2/apache2.conf'], 'nginx': [NGINX_T, NGINX_CONF], 'haproxy': ['etc/haproxy/haproxy.cfg', 'etc/haproxy/conf.d/*']}
LOOKED_ALL = LOOKED['httpd'] + LOOKED['nginx'] + LOOKED['haproxy']
POLICY_FILES = ['etc/crypto-policies/state/current', 'sos_commands/crypto/update-crypto-policies_--show', 'etc/crypto-policies/config']
PACKAGE_LISTS = ('installed-rpms', 'sos_commands/rpm/package-data', 'sos_commands/dpkg/dpkg_-l')
PACKAGE_OF = {'httpd-core': 'httpd', 'httpd': 'httpd', 'apache2': 'httpd', 'nginx-core': 'nginx', 'nginx': 'nginx', 'haproxy': 'haproxy'}
RE_PACKAGE = re.compile(r'^(?:ii\s+)?(httpd-core|httpd|apache2|nginx-core|nginx|haproxy)(?::\S+)?[-\s]+(?:\d+:)?(\d+(?:\.\d+)*)')
# never read as configuration, whatever includes it: a key, a certificate, a keystore by its name ...
KEY_SUFFIXES = ('.key', '.pem', '.crt', '.cer', '.der', '.csr', '.p12', '.pfx', '.jks', '.keytab')
# ... or by how it begins
RE_PEM = re.compile(r'^\s*-----BEGIN ')
FILES_MAX, DEPTH_MAX, CONFIG_BYTES = 400, 10, 1 << 20
S8 = {'label': 'Open the crypto policy check', 'tab': sc.TAB, 'sub_tab': 'sec_ssh', 'query': 'S8', 'title': 'Security > SSH & Authentication, searched for S8'}
ACTIONS = {'T1': [S8], 'T2': [S8]}
OLD = ('SSL 2.0', 'SSL 3.0', 'TLS 1.0', 'TLS 1.1')
# mod_ssl's SSLProtocol (ssl_cmd_protocol_parse): the versions a name stands for. "all" is every TLS version; SSLv3 is
# in it only where OpenSSL still has SSL 3.0 and the build did not take it out (RHEL's does), so it is not assumed
HTTPD_PROTOCOLS = {'sslv3': {'SSL 3.0'}, 'tlsv1': {'TLS 1.0'}, 'tlsv1.1': {'TLS 1.1'}, 'tlsv1.2': {'TLS 1.2'}, 'tlsv1.3': {'TLS 1.3'}, 'all': {'TLS 1.0', 'TLS 1.1', 'TLS 1.2', 'TLS 1.3'}}
NGINX_PROTOCOLS = {'sslv2': 'SSL 2.0', 'sslv3': 'SSL 3.0', 'tlsv1': 'TLS 1.0', 'tlsv1.1': 'TLS 1.1'}
NGINX_MODERN_DEFAULT = (1, 27, 3)       # "now TLSv1 and TLSv1.1 protocols are disabled by default" (nginx's CHANGES)
HAPROXY_MIN = {'sslv3': ['SSL 3.0', 'TLS 1.0', 'TLS 1.1'], 'tlsv1.0': ['TLS 1.0', 'TLS 1.1'], 'tlsv1.1': ['TLS 1.1']}
HAPROXY_FORCE = {'force-sslv3': ['SSL 3.0'], 'force-tlsv10': ['TLS 1.0'], 'force-tlsv11': ['TLS 1.1']}
HAPROXY_SECTIONS = {'global', 'defaults', 'frontend', 'backend', 'listen', 'userlist', 'peers', 'resolvers', 'mailers', 'cache', 'program', 'http-errors', 'ring', 'log-forward', 'fcgi-app', 'crt-store', 'traces', 'acme'}
# OpenSSL's cipher strings (openssl-ciphers(1)): what a written name stands for when it is weak
WEAK_WHY = {'NULL': 'no encryption', 'aNULL': 'no authentication (anonymous key exchange)', 'EXPORT': 'export grade (40 or 56 bits)', 'RC4': 'RC4', '3DES': '3DES', 'DES': 'single DES', 'MD5': 'MD5',
            'LOW': '56- and 64-bit ciphers', 'IDEA': 'IDEA', 'RC2': 'RC2', 'SECLEVEL0': 'security level 0 permits everything'}
WEAK_HIGH = {'NULL', 'aNULL', 'EXPORT'}
WEAK_KEYWORDS = {'NULL': 'NULL', 'ENULL': 'NULL', 'COMPLEMENTOFALL': 'NULL', 'ANULL': 'aNULL', 'ADH': 'aNULL', 'AECDH': 'aNULL', 'ANON': 'aNULL', 'ALL': 'aNULL', 'EXP': 'EXPORT', 'EXPORT': 'EXPORT', 'EXPORT40': 'EXPORT',
                 'EXPORT56': 'EXPORT', 'RC4': 'RC4', '3DES': '3DES', 'DES': 'DES', 'MD5': 'MD5', 'LOW': 'LOW', 'IDEA': 'IDEA', 'RC2': 'RC2'}
HTTPD_ALWAYS = ('aNULL', 'NULL', 'EXPORT')          # mod_ssl appends ":!aNULL:!eNULL:!EXP" to every SSLCipherSuite
RE_HTTPD_SECTION = re.compile(r'^<\s*(/?)\s*([A-Za-z]\w*)\s*(.*?)\s*>$')
HTTPD_TRANSPARENT = ('ifmodule', 'ifdefine', 'ifversion', 'iffile', 'ifdirective', 'ifsection')     # taken as true: what they hold counts
HTTPD_READ = ('sslengine', 'sslprotocol', 'sslciphersuite', 'sslcompression', 'sslinsecurerenegotiation', 'servername')


# ---------------------------------------------------------------- the report's files

def _key_name(rel):
    return rel.lower().endswith(KEY_SUFFIXES)


def files_of(report, pattern):
    """The files a path of a configuration names - a file, a wildcard, a directory (its files) - relative to the
    report and never outside it. A symbolic link counts when it stays inside (Debian's sites-enabled); a file named
    like a key or a certificate never does."""
    pattern = os.path.normpath(pattern.strip().strip('"\'').lstrip('/'))
    if not pattern or pattern == '.' or pattern.startswith('..'):
        return []
    root = os.path.realpath(report.root)
    out = []
    for path in sorted(reportfs.glob(os.path.join(glob.escape(report.root), pattern))):
        try:
            found = sorted(os.path.join(path, n) for n in reportfs.listdir(path)) if reportfs.isdir(path) else [path]
        except OSError:
            continue
        for p in found:
            real = os.path.realpath(p)
            if reportfs.isfile(real) and real.startswith(root + os.sep) and not _key_name(p) and not _key_name(real):
                out.append(os.path.relpath(p, report.root))
    return out[:FILES_MAX]


def config_text(report, rel):
    """A configuration file's text; '' for one that begins like a key or a certificate."""
    text = report.text(rel, CONFIG_BYTES)
    return '' if RE_PEM.match(text[:200]) else text


def installed(report):
    """({server: version}, the package list read) of the servers the package list names; (None, None) without one."""
    rel = report.first(*PACKAGE_LISTS)
    if not rel:
        return None, None
    out = {}
    for line in report.lines(rel):
        m = RE_PACKAGE.match(line)
        if m:
            out.setdefault(PACKAGE_OF[m.group(1)], m.group(2))
    return out, rel


def _version(text):
    return tuple(int(n) for n in re.findall(r'\d+', text or '')[:3])


def _unquote(value):
    value = value.strip()
    return value[1:-1] if len(value) > 1 and value[0] == value[-1] and value[0] in '"\'' else value


# ---------------------------------------------------------------- the cipher list

def _cipher_classes(token):
    """What is weak about one cipher string: a keyword (RC4), keywords joined by + (RC4+RSA: both at once) or a
    suite's name (ECDHE-RSA-RC4-SHA, TLS_RSA_WITH_RC4_128_SHA)."""
    out = set()
    for part in token.split('+'):
        key = part.strip().upper()
        if key in WEAK_KEYWORDS:
            out.add(WEAK_KEYWORDS[key])
            continue
        if key in ('ALL', 'DEFAULT', 'HIGH', 'MEDIUM') or not re.search(r'[-_]', key):
            continue
        names = [n for n in re.split(r'[-_]', key) if n]
        for i, n in enumerate(names):
            if n == 'DES':
                out.add('3DES' if 'CBC3' in names[i + 1:i + 2] or 'EDE' in names[i + 1:i + 2] else 'DES')
            elif n in ('RC4', '3DES', 'MD5', 'IDEA', 'RC2', 'NULL', 'ADH', 'AECDH', 'ANON', 'EXP', 'EXPORT', 'EXPORT40', 'EXPORT56', 'EXP1024'):
                out.add(WEAK_KEYWORDS.get(n, 'EXPORT'))
    return out


def weak_ciphers(spec, always_removed=()):
    """[(the cipher string as written, why it is weak, severity)] of an OpenSSL cipher list, read the way OpenSSL
    reads it: "!x" removes for good wherever it stands, "-x" removes what was added before it, "+x" only reorders,
    anything else adds. Only what is written is judged."""
    tokens = [t for t in re.split(r'[:,\s]+', spec.strip()) if t]
    gone = set(always_removed)
    for t in tokens:
        if t.startswith('!') and '+' not in t:
            gone |= _cipher_classes(t[1:])
    present = {}
    for t in tokens:
        if t.upper().startswith('@SECLEVEL='):
            if t.split('=', 1)[1] == '0':
                present[t] = {'SECLEVEL0'}
            else:
                present.pop('@SECLEVEL=0', None)
            continue
        if t[0] in '!+@':
            continue
        if t[0] == '-':
            if '+' not in t:
                removed = _cipher_classes(t[1:])
                present = {name: classes for name, classes in present.items() if not classes & removed}
            continue
        classes = _cipher_classes(t)
        if classes and not classes & gone:
            present[t] = classes
    out = []
    for name, classes in present.items():
        order = [c for c in WEAK_WHY if c in classes]
        out.append((name, ' and '.join(WEAK_WHY[c] for c in order) + (': ALL includes the anonymous suites unless !aNULL follows' if name.upper() == 'ALL' else ''),
                    'High' if classes & WEAK_HIGH else 'Medium'))
    return out


# ---------------------------------------------------------------- httpd

def httpd_logical_lines(text):
    """A configuration's directives, a line each: comments and blank lines dropped, a trailing backslash joined."""
    held = ''
    for raw in text.splitlines():
        line = held + raw.strip()
        held = ''
        if line.endswith('\\'):
            held = line[:-1] + ' '
            continue
        if line and not line.startswith('#'):
            yield line
    if held.strip():
        yield held.strip()


def httpd_config(report):
    """What httpd's configuration says about TLS, or None when the report holds none:
    {'files': the files read, 'main': {directive: (value, file)}, 'vhosts': [{'addr', 'file', 'set': {directive: (value, file)}}]}.
    The last value of a directive wins, as in httpd; <IfModule> and <IfDefine> are taken as true; what stands in a
    <Directory>, <Location>, <If> or any other section is left out."""
    for root, main, fallback in HTTPD_LAYOUTS:
        start = [root + '/' + main] if report.has(root + '/' + main) else [rel for pattern in fallback for rel in files_of(report, root + '/' + pattern)]
        if start:
            break
    else:
        return None
    conf = {'files': [], 'main': {}, 'vhosts': [], 'root': root}
    state = {'stack': [], 'vhost': None}

    def load(rel, depth=0):
        if rel in conf['files'] or depth > DEPTH_MAX or len(conf['files']) >= FILES_MAX:
            return
        conf['files'].append(rel)
        for line in httpd_logical_lines(config_text(report, rel)):
            if line.startswith('<'):
                m = RE_HTTPD_SECTION.match(line)
                if not m:
                    continue
                name = m.group(2).lower()
                if m.group(1):                       # </Section>
                    if state['stack']:
                        if state['stack'].pop() == 'virtualhost':
                            state['vhost'] = None
                    continue
                if name == 'virtualhost' and not any(state['stack']):          # at the top, or inside sections taken as true
                    state['vhost'] = {'addr': m.group(3) or '*', 'file': rel, 'set': {}}
                    conf['vhosts'].append(state['vhost'])
                    state['stack'].append('virtualhost')
                else:                                # a section taken as true, or one whose content is left out
                    state['stack'].append('' if name in HTTPD_TRANSPARENT and not m.group(3).startswith('!') else 'opaque')
                continue
            name, value = (line.split(None, 1) + [''])[:2]
            name, value = name.lower(), ' '.join(_unquote(value).split())
            if 'opaque' in state['stack']:
                continue
            if name in ('include', 'includeoptional'):
                for inc in files_of(report, value if value.startswith('/') else root + '/' + value):
                    load(inc, depth + 1)
            elif name in HTTPD_READ and value:
                if name == 'sslciphersuite':         # "SSLCipherSuite [SSL|TLSv1.3] list": the TLS 1.3 suites are not judged
                    first, _, rest = value.partition(' ')
                    if first.lower() == 'tlsv1.3' and rest.strip():
                        continue
                    value = _unquote(rest) if first.lower() == 'ssl' and rest.strip() else value
                (state['vhost']['set'] if state['vhost'] is not None else conf['main'])[name] = (value, rel)

    for rel in start:
        load(rel)
        state['stack'], state['vhost'] = [], None    # a section left open in one file does not swallow the next
    return conf


def httpd_old_protocols(value):
    """The versions before TLS 1.2 an SSLProtocol value enables, as mod_ssl reads it: +name adds, -name removes, a
    bare name replaces what was set before it."""
    on = set()
    for word in value.split():
        sign = word[0] if word[0] in '+-' else ''
        names = HTTPD_PROTOCOLS.get(word[len(sign):].lower())
        if names is None:
            continue
        on = on - names if sign == '-' else on | names if sign == '+' else set(names)
    return [p for p in OLD if p in on]


def httpd_servers(conf):
    out = []
    main = conf['main']
    hosts = [(v['set'], v['addr'], v['file']) for v in conf['vhosts']]
    if (main.get('sslengine', ('', ''))[0]).lower() == 'on':
        hosts.append(({}, '', conf['files'][0]))                 # the main server answers with TLS too
    for own, addr, rel in hosts:
        get = lambda key: own.get(key) or main.get(key) or (None, None)   # noqa: E731
        if (get('sslengine')[0] or '').lower() != 'on':
            continue
        name = own.get('servername', (None,))[0] if addr else main.get('servername', (None,))[0]
        proto, proto_where = get('sslprotocol')
        ciphers, ciphers_where = get('sslciphersuite')
        out.append({'server': 'httpd', 'kind': 'httpd virtual host' if addr else 'httpd main server', 'name': sc.text(f"{name} ({addr})" if name and addr else name or addr or 'the main server', 120), 'where': rel,
                    'proto': f"SSLProtocol {proto}" if proto else None, 'proto_where': proto_where, 'old': httpd_old_protocols(proto) if proto else [],
                    'ciphers': ciphers, 'ciphers_name': 'SSLCipherSuite', 'ciphers_where': ciphers_where, 'ciphers_gone': HTTPD_ALWAYS,
                    'switches': [(label, get(key)[1]) for key, label in (('sslcompression', 'SSLCompression'), ('sslinsecurerenegotiation', 'SSLInsecureRenegotiation')) if (get(key)[0] or '').lower() == 'on']})
    return out


# ---------------------------------------------------------------- nginx

def nginx_tokens(text):
    """nginx's configuration as tokens: ('w', a word), (';', ''), ('{', ''), ('}', ''). Comments are dropped, a
    quoted string is one word, ${name} stays in its word."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c.isspace():
            i += 1
        elif c == '#':
            while i < n and text[i] != '\n':
                i += 1
        elif c in ';{}':
            out.append((c, ''))
            i += 1
        elif c in '"\'':
            j, buf = i + 1, []
            while j < n and text[j] != c:
                if text[j] == '\\' and j + 1 < n:
                    j += 1
                buf.append(text[j])
                j += 1
            out.append(('w', ''.join(buf)))
            i = j + 1
        else:
            j = i
            while j < n and not text[j].isspace() and text[j] not in ';{}':
                if text[j] == '\\' and j + 1 < n:
                    j += 1
                elif text[j] == '$' and j + 1 < n and text[j + 1] == '{':
                    end = text.find('}', j)
                    j = end if end > 0 else j
                j += 1
            out.append(('w', text[i:j]))
            i = j
    return out


def nginx_dump(text):
    """{file: its text} of `nginx -T`, in the order nginx printed them ("# configuration file /etc/nginx/nginx.conf:")."""
    files, name, buf = {}, None, []
    for line in text.splitlines():
        m = re.match(r'^# configuration file (\S+):\s*$', line)
        if m:
            if name:
                files[name] = '\n'.join(buf)
            name, buf = m.group(1).lstrip('/'), []
        elif name:
            buf.append(line)
    if name:
        files[name] = '\n'.join(buf)
    return files


def nginx_config(report):
    """nginx's configuration as a tree, or None when the report holds none: {'files': the files read, 'effective':
    True when they come from `nginx -T`, 'tree': [(directive, its arguments, its block or None, the file)]}. An
    include is read where it stands."""
    dump = nginx_dump(report.text(NGINX_T, 8 * CONFIG_BYTES)) if report.has(NGINX_T) else {}
    dump = {rel: text for rel, text in dump.items() if not _key_name(rel)}
    if dump:
        main = next(iter(dump))
    elif report.has(NGINX_CONF):
        main = NGINX_CONF
    else:
        return None
    conf = {'files': [], 'effective': bool(dump), 'source': NGINX_T if dump else NGINX_CONF}
    prefix = os.path.dirname(main)

    def block(tokens, pos, rel, depth):
        children, words = [], []
        while pos < len(tokens):
            kind, word = tokens[pos]
            pos += 1
            if kind == 'w':
                words.append(word)
            elif kind == ';':
                if words and words[0] == 'include' and len(words) > 1:
                    pattern = os.path.normpath(words[1].lstrip('/') if words[1].startswith('/') else prefix + '/' + words[1])
                    for inc in (sorted(f for f in dump if fnmatch.fnmatchcase(f, pattern)) if dump else files_of(report, pattern)):
                        children += load(inc, depth + 1)
                elif words:
                    children.append((words[0], words[1:], None, rel))
                words = []
            elif kind == '{':
                sub, pos = block(tokens, pos, rel, depth)
                if words:
                    children.append((words[0], words[1:], sub, rel))
                words = []
            else:
                return children, pos
        return children, pos

    def load(rel, depth=0):
        if depth > DEPTH_MAX or len(conf['files']) >= FILES_MAX:
            return []
        conf['files'].append(rel)
        return block(nginx_tokens(dump[rel] if dump else config_text(report, rel)), 0, rel, depth)[0]

    try:
        conf['tree'] = load(main)
    except RecursionError:                           # braces nested deeper than any configuration: not readable
        conf['tree'] = []
    return conf


def nginx_version(report, packages):
    m = re.search(r'nginx version: \S+?/(\d+(?:\.\d+)+)', report.text(NGINX_V, 4096))
    return _version(m.group(1) if m else (packages or {}).get('nginx'))


def nginx_servers(conf):
    out = []
    for name, _args, sub, _rel in conf['tree']:
        if name not in ('http', 'stream') or sub is None:
            continue
        first = lambda children, key: next(((' '.join(a), r) for n, a, s, r in children if n == key and s is None and a), (None, None))   # noqa: E731
        for n2, _a2, server, rel in sub:
            if n2 != 'server' or server is None:
                continue
            get = lambda key: first(server, key) if first(server, key)[0] is not None else first(sub, key)   # noqa: E731
            listens = [a[0] for n, a, s, _r in server if n == 'listen' and s is None and a and ({'ssl', 'quic'} & set(a[1:]) or get('ssl')[0] == 'on')]
            if not listens:
                continue
            host = first(server, 'server_name')[0]
            proto, proto_where = get('ssl_protocols')
            ciphers, ciphers_where = get('ssl_ciphers')
            old = [NGINX_PROTOCOLS[w.lower()] for w in (proto or '').split() if w.lower() in NGINX_PROTOCOLS]
            out.append({'server': 'nginx', 'kind': 'nginx server' if name == 'http' else 'nginx stream server', 'name': sc.text(f"{host.split()[0] if host else 'no server_name'} ({', '.join(listens[:3])})", 120), 'where': rel,
                        'proto': f"ssl_protocols {proto}" if proto else None, 'proto_where': proto_where, 'old': [p for p in OLD if p in old],
                        'ciphers': ciphers, 'ciphers_name': 'ssl_ciphers', 'ciphers_where': ciphers_where, 'ciphers_gone': (), 'switches': []})
    return out


# ---------------------------------------------------------------- HAProxy

def haproxy_config(report):
    """HAProxy's bind lines with ssl and its global defaults, or None when the report holds no haproxy.cfg:
    {'files', 'options': (the words of ssl-default-bind-options, file), 'ciphers': (ssl-default-bind-ciphers, file),
    'binds': [(section, address, the line's words, file)]}. Only option names and version names are kept - never a
    whole line (a bind line names certificate files, a server line can hold a password)."""
    main = report.first(*HAPROXY_CFG)
    if not main:
        return None
    conf = {'files': [main] + [rel for rel in files_of(report, os.path.dirname(main) + '/conf.d/*') if rel != main], 'options': ([], None), 'ciphers': (None, None), 'binds': []}
    for rel in conf['files']:
        section = ''
        for raw in config_text(report, rel).splitlines():
            words = raw.split('#', 1)[0].split()
            if not words:
                continue
            if words[0] in HAPROXY_SECTIONS:
                section = ' '.join(words[:2])
            elif section == 'global' and words[0] == 'ssl-default-bind-options':
                conf['options'] = (conf['options'][0] + words[1:], rel)
            elif section == 'global' and words[0] == 'ssl-default-bind-ciphers' and len(words) > 1:
                conf['ciphers'] = (words[1], rel)
            elif words[0] == 'bind' and len(words) > 2 and 'ssl' in words[2:] and section.split(' ')[0] in ('frontend', 'listen'):
                conf['binds'].append((section, words[1], words[2:], rel))
    return conf


def haproxy_old_protocols(words):
    """(the old versions a list of bind options allows, the option that says so) - (None, None) when it names no
    version: ssl-min-ver and the force-* options; the older no-* options only take versions away."""
    low = [w.lower() for w in words]
    for opt, versions in HAPROXY_FORCE.items():
        if opt in low:
            return versions, opt
    if 'ssl-min-ver' in low[:-1]:
        version = words[low.index('ssl-min-ver') + 1]
        return HAPROXY_MIN.get(version.lower(), []), f"ssl-min-ver {version}"
    if any(w.startswith('force-tlsv') for w in low):
        return [], next(w for w in low if w.startswith('force-tlsv'))
    return None, None


def haproxy_servers(conf):
    out = []
    for section, addr, words, rel in conf['binds']:
        old, said = haproxy_old_protocols(words)
        where = rel
        if old is None:
            old, said = haproxy_old_protocols(conf['options'][0])
            where = conf['options'][1]
            said = f"ssl-default-bind-options {said}" if said else None
        low = [w.lower() for w in words]
        ciphers, ciphers_where, ciphers_name = (words[low.index('ciphers') + 1], rel, 'ciphers') if 'ciphers' in low[:-1] else (conf['ciphers'][0], conf['ciphers'][1], 'ssl-default-bind-ciphers')
        out.append({'server': 'haproxy', 'kind': 'HAProxy bind', 'name': sc.text(f"{section} ({addr})", 120), 'where': rel, 'proto': said, 'proto_where': where, 'old': old or [],
                    'ciphers': ciphers, 'ciphers_name': ciphers_name, 'ciphers_where': ciphers_where, 'ciphers_gone': (), 'switches': []})
    return out


# ---------------------------------------------------------------- the checks

def _count(servers):
    """'3 TLS servers read (2 httpd virtual hosts, 1 nginx server)'."""
    kinds = {}
    for s in servers:
        kinds[s['kind']] = kinds.get(s['kind'], 0) + 1
    return f"{sc._kinds.plural_s(len(servers), 'TLS server')} read (" + ', '.join(sc._kinds.plural_s(n, k) for k, n in kinds.items()) + ')'


def _and(words):
    return ', '.join(words[:-1]) + (' and ' if len(words) > 1 else '') + words[-1]


def _names(servers, n=3):
    return ', '.join(s['name'] for s in servers[:n]) + (' …' if len(servers) > n else '')


def evaluate(directory):
    report = sc.Report(directory)
    packages, package_list = installed(report)
    confs = {'httpd': httpd_config(report), 'nginx': nginx_config(report), 'haproxy': haproxy_config(report)}
    read = [s for s in SERVERS if confs[s] is not None]
    # installed by the package list, but its configuration is not in the report: never a pass for what it would say
    absent = [s for s in SERVERS if confs[s] is None and packages and s in packages]
    out = []

    def no_config(cids):
        if packages is not None and not absent:
            return [sc.not_applicable(c, f"no web server or proxy is installed: no httpd, nginx or haproxy package in {package_list}") for c in cids]
        names = ', '.join(LABEL[s] for s in absent)
        return [sc.missing(c, f"No {names} configuration in this sosreport" if absent else 'No web server configuration in this sosreport', [rel for s in absent for rel in LOOKED[s]] or LOOKED_ALL,
                           f"{names} {'is' if len(absent) == 1 else 'are'} installed ({package_list}), but sos ran without the {', '.join(PLUGIN[s] for s in absent)} plugin{'s' if len(absent) != 1 else ''}" if absent
                           else 'sos ran without the apache, nginx and haproxy plugins, or the host runs none of them; without a package list it cannot be told which') for c in cids]

    def absent_missing(cid):
        names = ', '.join(LABEL[s] for s in absent)
        return sc.missing(cid, f"No {names} configuration in this sosreport", [rel for s in absent for rel in LOOKED[s]],
                          f"{names} {'is' if len(absent) == 1 else 'are'} installed ({package_list}), but sos ran without the {', '.join(PLUGIN[s] for s in absent)} plugin{'s' if len(absent) != 1 else ''}; "
                          f"what was read of {', '.join(LABEL[s] for s in read)} shows nothing wrong")

    if not read:
        out += no_config(('T1', 'T2', 'T3'))
    else:
        servers = (httpd_servers(confs['httpd']) if confs['httpd'] else []) + (nginx_servers(confs['nginx']) if confs['nginx'] else []) + (haproxy_servers(confs['haproxy']) if confs['haproxy'] else [])
        sources = ', '.join(confs[s]['source'] if s == 'nginx' else confs[s]['files'][0] for s in read)
        files = sum(len(confs[s]['files']) for s in read)
        read_note = f"{_count(servers)} in {sc._kinds.plural_s(files, 'file')} from {sources}" if servers else ''
        policy, _where = crypto_policy(report)
        if not servers:
            why = f"no TLS server is configured: {', '.join(LABEL[s] for s in read)} {'has' if len(read) == 1 else 'have'} no virtual host with SSLEngine on, no server that listens with ssl and no bind line with ssl ({sources})"
            out += [absent_missing(c) if absent else sc.not_applicable(c, why) for c in ('T1', 'T2')]
        else:
            # T1: the protocol versions
            items, worst, unset, undecided = [], None, [], []
            for s in servers:
                if s['old']:
                    items.append(sc.item(s['name'], f"{s['proto']}: {_and(s['old'])} {'is' if len(s['old']) == 1 else 'are'} enabled", kind=s['kind'], where=s['proto_where']))
                    worst = 'High' if {'SSL 2.0', 'SSL 3.0'} & set(s['old']) else worst
                elif s['proto'] is None and s['server'] != 'haproxy':      # HAProxy's own default is a minimum of its own (TLSv1.2 in current versions)
                    unset.append(s)
            if unset and not policy:                 # no crypto policy to leave it to: the server's own default decides
                modern = nginx_version(report, packages) >= NGINX_MODERN_DEFAULT
                undecided = [s for s in unset if s['server'] == 'httpd' or (s['server'] == 'nginx' and not modern)]
            note = read_note
            if unset:
                left = [s for s in unset if s not in undecided]
                note += f"; the versions are not set for {_names(unset)}" + (f": the system crypto policy ({policy}) decides (S8)" if policy else ': the default of the server' if left and not undecided else '')
            if items:
                out.append(sc.violation('T1', items, note, severity=worst))
            elif undecided:
                out.append(sc.missing('T1', 'No crypto policy in this sosreport', POLICY_FILES,
                                      f"the versions are not set for {_names(undecided)}, and the report does not say what decides them then: on RHEL 8 and later the system crypto policy (sos ran without the crypto plugin), "
                                      "elsewhere the server's own default - mod_ssl's \"all -SSLv3\" and that of nginx before 1.27.3 leave TLS 1.0 and TLS 1.1 on"))
            elif absent:
                out.append(absent_missing('T1'))
            else:
                out.append(sc.passed('T1', note))
            # T2: the cipher lists
            items, worst, left = [], None, []
            for s in servers:
                if s['ciphers'] is None or s['ciphers'].upper().startswith('PROFILE='):
                    left.append(s)
                    continue
                for name, why, sev in weak_ciphers(s['ciphers'], s['ciphers_gone']):
                    items.append(sc.item(s['name'], f"{s['ciphers_name']} names {sc.text(name, 60)}: {why}", kind=s['kind'], where=s['ciphers_where']))
                    worst = 'High' if sev == 'High' else worst
            note = read_note + (f"; the list is not set, or is PROFILE=SYSTEM, for {_names(left)}: OpenSSL's default applies, on RHEL the system crypto policy{f' ({policy})' if policy else ''} decides (S8)" if left else '')
            out.append(sc.violation('T2', items, note, severity=worst) if items else absent_missing('T2') if absent else sc.passed('T2', note))
        # T3: mod_ssl's switches
        if confs['httpd'] is None:
            if packages is not None and 'httpd' not in packages:
                out.append(sc.not_applicable('T3', f"httpd is not installed (no httpd or apache2 package in {package_list}); nginx and HAProxy have no such switch"))
            else:
                out.append(sc.missing('T3', 'No httpd configuration in this sosreport', LOOKED['httpd'],
                                      f"httpd is installed ({package_list}), but sos ran without the apache plugin" if packages else 'sos ran without the apache plugin, or the host runs no httpd; without a package list it cannot be told which'))
        else:
            mine = [s for s in servers if s['server'] == 'httpd']
            if not mine:
                out.append(sc.not_applicable('T3', f"httpd has no virtual host with SSLEngine on ({confs['httpd']['files'][0]})"))
            else:
                what = {'SSLCompression': 'on: TLS compression leaks what is sent beside a secret (CRIME)', 'SSLInsecureRenegotiation': 'on: renegotiation with clients that lack the fix for CVE-2009-3555'}
                out.append(sc.judged('T3', [sc.item(s['name'], f"{label} {what[label]}", kind=s['kind'], where=where) for s in mine for label, where in s['switches']],
                                     f"{sc._kinds.plural_s(len(mine), 'httpd TLS server')} in {sc._kinds.plural_s(len(confs['httpd']['files']), 'file')} from {confs['httpd']['files'][0]}"))
    return sorted(out, key=lambda r: int(r['id'][1:]))


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
