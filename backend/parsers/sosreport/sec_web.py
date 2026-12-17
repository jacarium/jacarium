"""Security > Web Access Logs of a sosreport: who probed the web server, read from its own access logs (checks W1, W2).

Why: an automated attack on a web application shows in the access log before it shows anywhere else. Microsoft Threat
Intelligence's report on the ARTEX framework (2026-11-25) names two signs. The weak one is the user agent: ARTEX sends
`artex-enrich/*` and `norma/*` by default, and the scanners it runs announce themselves too - but whoever runs them
can change that, and does. The durable one is behaviour: one address asking for a wide variety of paths in a very
short time and mostly being refused. Its Sentinel query flags a client with 100 or more distinct paths and 50 or more
client errors in one minute; W2 uses the same numbers.

Read: the access logs sos copies. Its apache plugin (sos/report/plugins/apache.py) takes var/log/httpd/access_log and
ssl_access_log (httpd22, httpd24 too) on Red Hat, var/log/apache2/access.log, ssl_access.log and
other_vhosts_access.log on Debian; its nginx plugin var/log/nginx/access.log; its haproxy plugin var/log/haproxy.log.
The rotated logs come only with --all-logs (or -k apache.log / -k nginx.log), and without it a log over sos's size
limit (--log-size, 25 MB) is cut to its end and stored under sos_strings/<plugin>/<path with dots>.tailed, with a
symbolic link at its place: both are looked for.

Formats: the common and the combined log format of httpd and nginx (the vhost-prefixed form of Debian's
other_vhosts_access.log too), and HAProxy's HTTP log line (no user agent in it: W2 only). A log in a format of the
site's own is not guessed at: when no line of the logs can be read the checks are not judged.

Cost: the logs are read once, as a stream, a line at a time (shared with Security Checks through scan_once). What is
kept is bounded whatever the size of the log: the current minutes' clients (MINUTES_LIVE minutes, at most
CLIENTS_MAX clients each, at most PATHS_MAX path hashes a client - a path is hashed, never kept), and at most
TRACK_MAX listed clients. The same pass counts, per client and minute, the answers 401 and 403: Logins & Accounts
(L14, failed logins to services other than SSH) reads them from this scan instead of reading the logs again.

Never shown: a URL. A query string can hold a session id or a token, and a path can name a customer. A finding is an
address, a tool's name, counts, a time range and status codes.

Not judged: what was asked for (SQL injection strings, traversal sequences - a web application firewall's work),
whether an attack succeeded, the error log, logs of an application server behind the web server, web shells in the
document root (sos does not copy it)."""
import ipaddress
import re
from datetime import datetime, timedelta

from parsers.findings import human_count

from . import _seccheck as sc
from . import network_connections

SUB = 'sec_web'
PAGE = sc.checks_page(SUB, 'Web Access Logs checks')
ACCESS_LOGS = ('var/log/httpd*/*access_log*', 'var/log/apache2/*access.log*', 'var/log/nginx/*access.log*')
HAPROXY_LOGS = ('var/log/haproxy.log*',)
# a log over sos's size limit: its end, under the plugin's name
TAILED_ACCESS = ('sos_strings/apache/var.log.httpd*access_log*.tailed', 'sos_strings/apache/var.log.apache2*access.log*.tailed', 'sos_strings/nginx/var.log.nginx*access.log*.tailed')
TAILED_HAPROXY = ('sos_strings/haproxy/var.log.haproxy.log*.tailed',)
LOOKED = ['var/log/httpd/access_log', 'var/log/httpd/ssl_access_log', 'var/log/apache2/access.log', 'var/log/nginx/access.log', 'var/log/haproxy.log']
LIVE = ('access_log', 'ssl_access_log', 'access.log', 'ssl_access.log', 'other_vhosts_access.log', 'haproxy.log')
FILES_MAX = 24
# what says a web server is installed when no access log is in the report
SERVER_DIRS = (('etc/httpd', 'httpd'), ('etc/apache2', 'apache2'), ('etc/nginx', 'nginx'), ('etc/haproxy', 'haproxy'),
               ('sos_commands/apache', 'httpd'), ('sos_commands/nginx', 'nginx'), ('sos_commands/haproxy', 'haproxy'))
PACKAGE_LISTS = ('installed-rpms', 'sos_commands/rpm/package-data', 'installed-debs')
RE_SERVER_PACKAGE = re.compile(r'^(?:ii\s+)?(httpd|apache2|nginx|haproxy)(?:-core|-bin)?[-\s:]+\d')

BURST_PATHS = 100           # distinct paths from one address in one minute (Microsoft's query)
BURST_ERRORS = 50           # answers with a 4xx status among them
MINUTES_LIVE = 3            # minutes kept open: the lines of a busy server are not strictly in order
CLIENTS_MAX = 20000         # clients counted in one minute
PATHS_MAX = 5000            # path hashes kept for one client in one minute
TRACK_MAX = 5000            # clients a check lists
AUTH_BURST = 20             # answers 401 or 403 to one address in one minute (L14 on Logins & Accounts reads these)
AGENT_CACHE_MAX = 50000

# The common / combined log format (httpd's LogFormat "%h %l %u %t \"%r\" %>s %b \"%{Referer}i\" \"%{User-Agent}i\"",
# nginx's `combined`); Debian's other_vhosts_access.log puts "vhost:port " before it.
RE_ACCESS = re.compile(r'^(?:\S+ )?(\S+) \S+ \S+ \[([^\]]+)\] "([^"]*)" (\d{3}) \S+(?: "[^"]*" "([^"]*)")?')
# HAProxy's HTTP log (option httplog): client:port [accept date] frontend backend/server timers status bytes ... "request"
RE_HAPROXY = re.compile(r'haproxy\[\d+\]: \[?([0-9A-Fa-f.:]+?)\]?:\d+ \[([^\]]+)\] \S+ \S+ \S+ (\d{3}) .*"([A-Z]+) (\S+)')

# The user agents ARTEX sends by default (Microsoft's table): `artex-enrich/*` with the request that reads a new
# asset's page title, `norma/*` with the agents' own web-fetch tool. Matched as the product token of a user agent.
RE_ARTEX_AGENT = re.compile(r'(?:^|[\s;(,])(artex-enrich|norma)/')
ARTEX = 'ARTEX'
# The user agent a scanner sends unless told otherwise: (what is looked for in the lower-cased user agent, the tool).
# From the tool's own source: sqlmap (lib/core/settings.py: "sqlmap/<version>#<type> (https://sqlmap.org)"), Nmap's
# scripts (nselib/http.lua: "Mozilla/5.0 (compatible; Nmap Scripting Engine; https://nmap.org/book/nse.html)"),
# masscan (src/proto-http.c: "ivre-masscan/1.3 ..."), zgrab2 (modules/http/scanner.go: "Mozilla/5.0 zgrab/0.x"),
# gobuster (libgobuster/helpers.go: "gobuster/<version>"), ffuf (pkg/runner/simple.go: "Fuzz Faster U Fool
# v<version>"), feroxbuster (src/config/utils.rs: "feroxbuster/<version>"), WPScan (lib/wpscan/browser.rb: "WPScan
# v<version> (https://wpscan.com/wordpress-security-scanner)"), Hydra (hydra-http.c: "Mozilla/4.0 (Hydra)").
# From OWASP CRS's hand-kept list of scanners (regex-assembly/913100.ra), for tools whose current source sends a
# browser's or a random user agent by default but which are still seen under their names: Nuclei, Nikto, Wfuzz,
# DirBuster, Nessus, OpenVAS, WhatWeb, commix.
SCANNER_AGENTS = (('sqlmap/', 'sqlmap'), ('nmap scripting engine', 'Nmap Scripting Engine'), ('masscan/', 'masscan'), ('zgrab/', 'zgrab'), ('gobuster/', 'gobuster'),
                  ('fuzz faster u fool', 'ffuf'), ('feroxbuster/', 'feroxbuster'), ('wpscan v', 'WPScan'), ('(hydra)', 'Hydra'),
                  ('nuclei', 'Nuclei'), ('nikto', 'Nikto'), ('wfuzz', 'Wfuzz'), ('dirbuster', 'DirBuster'), ('nessus', 'Nessus'), ('openvas', 'OpenVAS'), ('whatweb', 'WhatWeb'), ('commix', 'commix'))
# the access logs in the Log Viewer, by the names it lists them under (their paths under var/log, rotations included)
ACCESS_SOURCES = ('httpd*/*access_log*', 'apache2/*access.log*', 'nginx/*access.log*', 'haproxy.log*')
LOG_VIEWER = sc.log_action('Open the access logs', ACCESS_SOURCES, '', 'the web access logs')
ACTIONS = {'W1': [LOG_VIEWER], 'W2': [LOG_VIEWER]}


def agent_tool(agent):
    """The tool a user agent names: ARTEX, a scanner of SCANNER_AGENTS, or ''."""
    low = agent.lower()
    if RE_ARTEX_AGENT.search(low):
        return ARTEX
    for needle, tool in SCANNER_AGENTS:
        if needle in low:
            return tool
    return ''


def is_internal(addr):
    """True for a private, loopback or link-local address; False for a public one and for a host name (a log
    written with HostnameLookups on): what is not known to be inside is not played down."""
    try:
        ipaddress.ip_address(addr.split('%')[0].strip('[]'))
    except ValueError:
        return False
    return not network_connections.is_public(addr)


def log_files(report):
    """(the access logs to read, oldest first; the HAProxy logs among them) - at most FILES_MAX, the newest kept."""
    def found(patterns):
        files = [f for pattern in patterns for f in report.glob(pattern) if report.signature([f])[0][1] > 0 and not f.endswith(('error_log', 'error.log'))]
        live = [f for f in files if f.rsplit('/', 1)[-1] in LIVE or f.endswith('.tailed')]
        return [f for f in files if f not in live] + live
    access, haproxy = found(ACCESS_LOGS + TAILED_ACCESS), found(HAPROXY_LOGS + TAILED_HAPROXY)
    return (access + haproxy)[-FILES_MAX:], set(haproxy)


def servers(report):
    """(the web servers the report shows are installed, whether it holds a package list): from the directories sos's
    plugins write and the package list."""
    names = [name for rel, name in SERVER_DIRS if report.has_dir(rel)]
    listed = False
    for rel in PACKAGE_LISTS:
        if report.has(rel):
            listed = True
            for line in report.lines(rel):
                m = RE_SERVER_PACKAGE.match(line)
                if m:
                    names.append(m.group(1))
            break
    return sorted(set(names)), listed


def _when(stamp):
    """A log's time as a number to compare by (0 when it is not in a form that is known): httpd's and nginx's
    "12/Oct/2026:03:10:00 +0000", HAProxy's "12/Oct/2026:03:10:00.123"."""
    for form in ('%d/%b/%Y:%H:%M:%S %z', '%d/%b/%Y:%H:%M:%S.%f', '%d/%b/%Y:%H:%M:%S'):
        try:
            return datetime.strptime(stamp, form).replace(tzinfo=None).timestamp() if form[-2:] != '%z' else datetime.strptime(stamp, form).timestamp()
        except ValueError:
            continue
    return 0


def _bump(counter, key, n=1):
    counter[key] = counter.get(key, 0) + n


def _seen(files, more):
    """Adds the files of `more` that `files` does not hold yet: the access logs a row's requests were read from."""
    files.extend(f for f in more if f not in files)


def client_files(found, files):
    """The access logs a row's client was found in - the files its counted requests were read from, in the order the
    scan read them: the row's Read from and its Logs links name these, never a log that holds no line of the client."""
    return [f for f in files if f in found.get('files', ())] or list(files)


def _scan(report, files, haproxy):
    s = {'files': files, 'lines': 0, 'requests': 0, 'unread': 0, 'with_agent': 0, 'first': '', 'last': '', 'agents': {}, 'agents_left': 0, 'bursts': {}, 'bursts_left': 0, 'refused': {}, 'refused_left': 0}
    live = {}               # minute -> {client: [path hashes, requests, 4xx answers, {status: n}]}
    tools = {}              # user agent -> tool: most requests repeat a few user agents

    def close(minute):
        for client, (paths, requests, errors, statuses, seen) in live.pop(minute).items():
            unauthorized, forbidden = statuses.get('401', 0), statuses.get('403', 0)
            if unauthorized + forbidden >= AUTH_BURST:         # L14: refused logins
                r = s['refused'].get(client)
                if r is None and len(s['refused']) >= TRACK_MAX:
                    s['refused_left'] += 1
                else:
                    if r is None:
                        r = s['refused'][client] = {'minutes': 0, 'first': minute, 'last': minute, '401': 0, '403': 0, 'files': []}
                    _seen(r['files'], seen)
                    r['minutes'] += 1
                    r['last'] = minute
                    r['401'] += unauthorized
                    r['403'] += forbidden
            if len(paths) < BURST_PATHS or errors < BURST_ERRORS:
                continue
            b = s['bursts'].get(client)
            if b is None:
                if len(s['bursts']) >= TRACK_MAX:
                    s['bursts_left'] += 1
                    continue
                b = s['bursts'][client] = {'minutes': 0, 'first': minute, 'last': minute, 'paths': 0, 'requests': 0, 'errors': 0, 'statuses': {}, 'files': []}
            _seen(b['files'], seen)
            b['minutes'] += 1
            b['last'] = minute
            b['paths'] = max(b['paths'], len(paths))
            b['requests'] += requests
            b['errors'] += errors
            for status, n in statuses.items():
                _bump(b['statuses'], status, n)

    spans = []              # (first, last) time of each file: the range of the logs is the earliest and the latest of them
    for rel in files:
        is_haproxy = rel in haproxy
        first = last = ''
        for line in report.lines(rel):
            s['lines'] += 1
            agent = None
            if is_haproxy:
                m = RE_HAPROXY.search(line)
                if not m:
                    s['unread'] += 1
                    continue
                client, stamp, status, target = m.group(1), m.group(2), m.group(3), m.group(5)
            else:
                m = RE_ACCESS.match(line)
                if not m:
                    s['unread'] += 1
                    continue
                client, stamp, request, status, agent = m.groups()
                parts = request.split(' ')
                target = parts[1] if len(parts) > 1 else request
            s['requests'] += 1
            first = first or stamp
            last = stamp
            # W2: the client's minute
            minute = stamp[:17]
            bucket = live.get(minute)
            if bucket is None:
                while len(live) >= MINUTES_LIVE:
                    close(next(iter(live)))
                bucket = live[minute] = {}
            c = bucket.get(client)
            if c is None and len(bucket) < CLIENTS_MAX:
                c = bucket[client] = [set(), 0, 0, {}, []]
            if c is not None:
                if rel not in c[4]:
                    c[4].append(rel)
                if len(c[0]) < PATHS_MAX:
                    c[0].add(hash(target.split('?', 1)[0][:400]))      # the path without its query string, hashed: never kept
                c[1] += 1
                if status[0] == '4':
                    c[2] += 1
                _bump(c[3], status)
            # W1: the user agent
            if agent is None:
                continue
            s['with_agent'] += 1
            tool = tools.get(agent)
            if tool is None:
                if len(tools) >= AGENT_CACHE_MAX:
                    tools.clear()
                tool = tools[agent] = agent_tool(agent)
            if tool:
                a = s['agents'].get((tool, client))
                if a is None:
                    if len(s['agents']) >= TRACK_MAX:
                        s['agents_left'] += 1
                        continue
                    a = s['agents'][(tool, client)] = {'requests': 0, 'first': stamp, 'last': stamp, 'statuses': {}, 'files': []}
                if rel not in a['files']:
                    a['files'].append(rel)
                a['requests'] += 1
                a['last'] = stamp
                _bump(a['statuses'], status)
        if first:
            spans.append((first, last))
    for minute in list(live):
        close(minute)
    if spans:
        s['first'], s['last'] = min((a for a, _b in spans), key=_when), max((b for _a, b in spans), key=_when)
    return s


def access_scan(report):
    """(the one pass over the access logs - None when the report holds none -, the files, the HAProxy logs among them)."""
    files, haproxy = log_files(report)
    if not files:
        return None, [], set()
    return sc.scan_once('weblog', report, files, lambda: _scan(report, files, haproxy)), files, haproxy


def _statuses(counter, n=3):
    top = sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))
    return ', '.join(f"{status} × {human_count(count)}" for status, count in top[:n]) + (' …' if len(top) > n else '')


def _client_link(client, files=()):
    """A client's lines in the access logs the scan read (`files`), in the Log Viewer."""
    return sc.log_link(client, [sc.log_source(f) for f in files] or ACCESS_SOURCES, client, 'the web access logs')


def row_window(found, files, haproxy, minutes=False):
    """The window a row's Logs links open the access logs at: from its first request (or minute) through its last, on
    the line's own clock as the Log Viewer shows an access log (sc.access_clock). None for a row read from an HAProxy
    log: the viewer lists that one by the time syslog wrote the line, which is after the time of the request the row
    states - a window of the request's times could leave its lines out."""
    if any(f in haproxy for f in client_files(found, files)):
        return None
    first, last = sc.access_clock(found.get('first')), sc.access_clock(found.get('last'))
    if not first or not last:
        return None
    first, last = min(first, last), max(first, last)
    return sc.at(first, last + timedelta(seconds=59) if minutes else last)


def _where(files):
    return ', '.join(files[:2]) + (f" and {len(files) - 2} more" if len(files) > 2 else '')


def evaluate(directory):
    report = sc.Report(directory)
    scan, files, haproxy = access_scan(report)
    ids = ('W1', 'W2')
    if scan is None:
        names, listed = servers(report)
        if names:
            return [sc.missing(cid, f"No web access log in this sosreport, though {', '.join(names)} is installed", LOOKED,
                               'the server logs elsewhere (a CustomLog or access_log of the site\'s own, or to the journal), or sos ran without the apache, nginx or haproxy plugin') for cid in ids]
        if listed:
            return [sc.not_applicable(cid, 'no web server (httpd, apache2, nginx, haproxy) in the package list and no access log in the report') for cid in ids]
        return [sc.missing(cid, 'No web access log in this sosreport', LOOKED, 'the host runs no web server, or sos ran without the apache, nginx or haproxy plugin') for cid in ids]
    where = _where(files)
    if not scan['requests']:
        reason = 'the logs hold no line' if not scan['lines'] else f"none of their {human_count(scan['lines'])} lines is in the common or combined log format (or HAProxy's HTTP log format): a format of the site's own is not read"
        return [sc.missing(cid, 'No request could be read from the web access logs of this sosreport', files, reason) for cid in ids]
    note = (f"{human_count(scan['requests'])} requests in {where}, {scan['first']} to {scan['last']}"
            + (f"; {human_count(scan['unread'])} lines in another format were not read" if scan['unread'] else ''))
    out = []

    # W1: user agents
    if not scan['with_agent']:
        out.append(sc.missing('W1', 'No user agent in the web access logs of this sosreport', files,
                              "the logs are in the common log format or HAProxy's, which record no user agent (httpd: the combined LogFormat; HAProxy: capture request header User-Agent)"))
    else:
        ranked = sorted(scan['agents'].items(), key=lambda kv: (kv[0][0] != ARTEX, -kv[1]['requests'], kv[0][1]))
        items = [sc.item(client, f"{human_count(a['requests'])} request{'s' if a['requests'] != 1 else ''} with " + ("ARTEX's default user agent" if tool == ARTEX else f"the user agent of {tool}")
                         + f", {a['first']} to {a['last']}; status {_statuses(a['statuses'])}" + ('; a private address: a scanner of your own?' if is_internal(client) else ''),
                         kind=tool, where=_where(client_files(a, files)), link=_client_link(client, files), logs=client_files(a, files), at=row_window(a, files, haproxy))
                 for (tool, client), a in ranked]
        outside = [key for key in scan['agents'] if not is_internal(key[1])]
        severity = 'Medium' if any(tool == ARTEX for tool, _c in outside) else (None if outside or not items else 'Info')
        out.append(sc.judged('W1', items, note + '; a user agent is what the client chose to send' + (f"; {scan['agents_left']} more requests of such tools from clients past the first {TRACK_MAX} are not listed" if scan['agents_left'] else ''),
                             severity=severity, total=len(scan['agents']) + (1 if scan['agents_left'] else 0) if items else None))

    # W2: bursts
    ranked = sorted(scan['bursts'].items(), key=lambda kv: (-kv[1]['minutes'], -kv[1]['paths'], kv[0]))
    items = [sc.item(client, f"{b['minutes']} minute{'s' if b['minutes'] != 1 else ''} with {BURST_PATHS} or more distinct paths and {BURST_ERRORS} or more 4xx answers: up to {human_count(b['paths'])} paths a minute, "
                             f"{human_count(b['requests'])} requests, {human_count(b['errors'])} of them 4xx; {b['first']} to {b['last']}; status {_statuses(b['statuses'])}"
                     + ('; a private address: a scanner of your own, or a proxy in front of the server?' if is_internal(client) else ''),
                     kind='Client', where=_where(client_files(b, files)), link=_client_link(client, files), logs=client_files(b, files), at=row_window(b, files, haproxy, minutes=True))
             for client, b in ranked]
    severity = None if any(not is_internal(client) for client in scan['bursts']) or not items else 'Low'
    out.append(sc.judged('W2', items, note + (f"; {scan['bursts_left']} more such clients are not listed" if scan['bursts_left'] else ''), severity=severity))
    return out


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
