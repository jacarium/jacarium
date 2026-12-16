"""Network > Connections: every socket of the host at the moment sos ran, from the networking plugin's captures.

Read, the first that holds sockets:

    sos_commands/networking/ss_-peaonmi         `ss -peaonmi` (sos 3.6+ / 4.x): one line per socket and, with -m / -i,
                                                indented lines of memory and TCP details under it
    sos_commands/networking/ss_*                any other ss capture with the Netid header
    sos_commands/networking/netstat_-W_-neopa   `netstat -W -neopa` (netstat_-neopa on an old sos; `netstat` at the
                                                report's root is the same capture)

Both tools are read into one row shape: protocol (tcp, udp, sctp, raw, the unix / netlink / packet families), state
by its kernel name (ESTABLISHED, LISTEN, TIME_WAIT, CLOSE_WAIT, SYN_SENT, SYN_RECV, FIN_WAIT1 ... - ss prints ESTAB,
TIME-WAIT, CLOSE-WAIT), local and peer address and port, the first process that holds the socket (its pid, how many
more share it) and the socket's user (ss prints `uid:` only when it is not root; the name comes from etc/passwd).

The file is read as a stream, a line at a time. The page gets the internet sockets first and at most ROWS_MAX rows
(the counts say the rest); the summary the charts and the Findings read counts every socket.

Findings: services listening on every interface (0.0.0.0, ::, *), with the ones on a port that should not be
reachable named apart; many CLOSE_WAIT (a process that does not close its sockets) or SYN_RECV (a backlog, a SYN
flood); outgoing connections to ports that are not a common service's, the ports malware is known for named apart;
many connections from one remote address. Report content is untrusted text: split and matched, never interpreted."""
import ipaddress
import os
import re

from parsers.findings import finding, human_count, no_data, sort_findings

from ._common import open_text, report_root
from parsers import reportfs

SS_FIRST = 'sos_commands/networking/ss_-peaonmi'
NETSTAT_SOURCES = ('sos_commands/networking/netstat_-W_-neopa', 'sos_commands/networking/netstat_-neopa', 'netstat')
LOOKED = [SS_FIRST, 'sos_commands/networking/ss_*', NETSTAT_SOURCES[0], NETSTAT_SOURCES[1]]
ROWS_MAX = 20000            # the rows the page holds (internet sockets first)
INFO_MAX = 400              # the characters of ss's detail lines kept per socket
TOP = 8                     # the rows of a chart
CLOSE_WAIT_WARN = 50
SYN_RECV_WARN = 50
ONE_REMOTE_WARN = 100       # connections from one remote address

INET = ('tcp', 'udp', 'sctp', 'raw', 'mptcp', 'dccp', 'icmp6', 'udplite')
STATES = {'ESTAB': 'ESTABLISHED', 'TIME-WAIT': 'TIME_WAIT', 'CLOSE-WAIT': 'CLOSE_WAIT', 'SYN-SENT': 'SYN_SENT', 'SYN-RECV': 'SYN_RECV', 'FIN-WAIT-1': 'FIN_WAIT1',
          'FIN-WAIT-2': 'FIN_WAIT2', 'LAST-ACK': 'LAST_ACK', 'LISTENING': 'LISTEN', 'CONNECTED': 'ESTABLISHED', 'UNCONN': 'UNCONN', 'CLOSED': 'CLOSED', 'CLOSING': 'CLOSING', 'LISTEN': 'LISTEN'}
NETSTAT_STATES = {'LISTEN', 'ESTABLISHED', 'TIME_WAIT', 'CLOSE_WAIT', 'SYN_SENT', 'SYN_RECV', 'FIN_WAIT1', 'FIN_WAIT2', 'LAST_ACK', 'CLOSING', 'CLOSE', 'CLOSED', 'UNKNOWN'}
# the chart colours of the states (diagChart's roles): established = ok, the half-closed and half-open ones warn
STATE_ROLES = {'ESTABLISHED': 'ok', 'LISTEN': 'cat2', 'UNCONN': 'cat3', 'TIME_WAIT': 'cat4', 'CLOSE_WAIT': 'warn', 'SYN_RECV': 'warn', 'SYN_SENT': 'warn', 'FIN_WAIT1': 'cat5', 'FIN_WAIT2': 'cat5', 'LAST_ACK': 'cat5', 'CLOSING': 'cat5'}
WILDCARDS = ('0.0.0.0', '::', '*', '')

# A service that should not answer on every interface: clear-text logins, databases and caches without
# authentication by default, remote APIs that give the host away. {port: (name, why)}
RISKY_PORTS = {
    21: ('ftp', 'clear-text file transfer'), 23: ('telnet', 'clear-text logins'), 69: ('tftp', 'file transfer without authentication'),
    512: ('rexec', 'clear-text remote execution'), 513: ('rlogin', 'clear-text logins'), 514: ('rsh', 'remote shell without encryption'),
    873: ('rsync', 'rsync daemon'), 2375: ('docker', 'the Docker API without TLS: root on the host'), 2379: ('etcd', 'etcd client API'),
    3306: ('mysql', 'database'), 5432: ('postgresql', 'database'), 5900: ('vnc', 'remote desktop'), 5984: ('couchdb', 'database'),
    6379: ('redis', 'a cache without authentication by default'), 9200: ('elasticsearch', 'search API without authentication by default'),
    11211: ('memcached', 'a cache without authentication'), 27017: ('mongodb', 'database'),
}
# Ports an outgoing connection is expected on (the common services); anything else is listed, never judged as bad
COMMON_PORTS = {20, 21, 22, 25, 53, 67, 68, 80, 88, 110, 111, 123, 137, 138, 139, 143, 161, 162, 389, 443, 445, 464, 465, 514, 587, 636, 749, 853, 873, 993, 995, 1433, 1521, 2049,
                2379, 2380, 3260, 3306, 3389, 4369, 5000, 5432, 5671, 5672, 6379, 6443, 6514, 8000, 8080, 8443, 9090, 9092, 9100, 9200, 9300, 11211, 15672, 27017}
# The stratum ports of mining pools. All but four are in Falco's `miner_ports` (falcosecurity/rules, the rule "Detect
# outbound connections to common miner pool ports", T1496): 3333, 3334, 5556, 7778, 14433, 14444, 45560, 45700 and
# the shared 4444, 5555, 6666, 7777, 8888, 9999. The four are the ports the two largest Monero pools give today:
# MoneroOcean 10128 (20128 with TLS), Nanopool 10300 (10343 with TLS; Nanopool's own help page). Pool lists also give
# SupportXMR 3333 / 5555 / 7777 (TLS 3334 / 5556 / 7778) and HashVault 5555 / 6666 / 7777. A port is a hint, never
# proof: Falco's rule asks for the pool's name beside the port and ships disabled, and ss shows no names. So there
# are two sets - the ports little else uses, and the ones ordinary software uses too (4444 is Metasploit's handler
# and JBoss, 5555 adb, 6666 IRC, 7777, 8888 and 9999 development servers), which count only with a second reason
# (Security > Processes & Persistence, P14). The rest of Falco's list is left out: 25, 8000, 8001, 8008, 8080 and
# 8118 are mail and web ports that say nothing without the pool's name, 8333 and 9332 are coin daemons' own ports,
# and no second source was found for 3335, 3336, 3357, 5588, 5730, 6099 or 8899. A pool reached on 80 or 443 is
# not seen here at all.
POOL_PORTS = frozenset((3333, 3334, 5556, 7778, 10128, 10300, 10343, 14433, 14444, 20128, 45560, 45700))
POOL_PORTS_SHARED = frozenset((4444, 5555, 6666, 7777, 8888, 9999))
# Ports malware is known for: the default of common backdoors and reverse-shell handlers, IRC command channels,
# the stratum ports of mining pools
SUSPECT_PORTS = {1337: 'a common backdoor port', 4444: 'the default handler port of Metasploit', 5555: 'a common backdoor port', 6666: 'IRC, used as a command channel',
                 6667: 'IRC, used as a command channel', 6697: 'IRC over TLS, used as a command channel', 9001: 'the default Tor relay port', 9050: 'the Tor SOCKS port',
                 12345: 'a common backdoor port', 31337: 'a common backdoor port', 7777: 'a mining pool (stratum)', **{port: 'a mining pool (stratum)' for port in POOL_PORTS}}
# Addresses that are not on the internet: this host, the private networks (RFC 1918, RFC 4193), link-local, the
# carrier-grade NAT range, multicast and the unspecified address. Everything else is public - the documentation
# ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32) too: no real host has a peer there, and a
# made-up report can only use those for an address on the internet.
NOT_PUBLIC = tuple(ipaddress.ip_network(n) for n in ('0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '224.0.0.0/3',
                                                     '::/127', 'fc00::/7', 'fe80::/10', 'ff00::/8'))

RE_USERS = re.compile(r'users:\(\((.*?)\)\)')
RE_USER = re.compile(r'"([^"]*)",pid=(\d+)')
RE_UID = re.compile(r'\buid:(\d+)')
RE_CGROUP = re.compile(r'\bcgroup:(\S+)')
RE_TIMER = re.compile(r'\btimer:\(([^)]*)\)')
RE_NETSTAT_PROG = re.compile(r'^(\d+)/(.*?)(?:\s{2,}.*|\s+(?:off|on|keepalive|timewait|probe|unkn-\d+)\s*\(.*)?$')


def split_endpoint(value):
    """'192.0.2.10:443' / '[::1]:25' / ':::22' / '*:80' / '127.0.0.53%lo:53' -> (address, port); a unix or netlink
    endpoint has no port."""
    value = value.strip()
    if value.startswith('['):
        addr, _, port = value[1:].partition(']')
        return addr, port.lstrip(':')
    addr, sep, port = value.rpartition(':')
    if not sep:
        return value, ''
    return addr or '*', port


def is_wildcard(addr):
    return addr.split('%')[0] in WILDCARDS


def is_loopback(addr):
    a = addr.split('%')[0]
    return a.startswith('127.') or a in ('::1', 'localhost') or a.startswith('::ffff:127.')


def is_public(addr):
    """True for an address on the internet (see NOT_PUBLIC); False for a private, loopback or link-local one and for
    anything that is not an address (a wildcard, a name)."""
    try:
        ip = ipaddress.ip_address(addr.split('%')[0].strip('[]'))
    except ValueError:
        return False
    ip = getattr(ip, 'ipv4_mapped', None) or ip
    return not any(ip.version == net.version and ip in net for net in NOT_PUBLIC)


def _port(value):
    return int(value) if value.isdigit() else None


def _row(proto, state, local, peer, recvq='', sendq=''):
    laddr, lport = split_endpoint(local)
    paddr, pport = split_endpoint(peer)
    return {'proto': proto, 'state': STATES.get(state, state) or '-', 'laddr': laddr, 'lport': lport, 'paddr': paddr, 'pport': pport, 'process': '', 'pid': '', 'user': '',
            'procs': 0, 'recvq': recvq, 'sendq': sendq, 'info': ''}


def parse_ss(lines, users=None):
    """`ss` output (any option set that prints the Netid header) into rows; a generator."""
    users = users or {}
    row = None
    for line in lines:
        if not line.strip():
            continue
        if line[0] in ' \t':                     # -m / -i: the socket's memory and TCP details
            if row is not None and len(row['info']) < INFO_MAX:
                row['info'] = (row['info'] + ' ' + ' '.join(line.split()))[:INFO_MAX].strip()
            continue
        parts = line.split()
        if parts[0] == 'Netid' or len(parts) < 5:
            continue
        if row is not None:
            yield row
        proto = parts[0]
        if proto.startswith('u_') and len(parts) >= 8:       # a unix socket: "path inode" on both sides
            row = _row(proto, parts[1], '', '', parts[2], parts[3])
            row['laddr'], row['lport'], row['paddr'], row['pport'] = parts[4], '', parts[6], ''
            rest = ' '.join(parts[8:])
        else:
            row = _row(proto, parts[1], parts[4], parts[5] if len(parts) > 5 else '', parts[2], parts[3])
            rest = ' '.join(parts[6:])
        m = RE_USERS.search(rest)
        if m:
            procs = RE_USER.findall(m.group(1))
            if procs:
                row['process'], row['pid'], row['procs'] = procs[0][0], procs[0][1], len({p[1] for p in procs})
        uid = RE_UID.search(rest)
        if proto in INET:
            row['user'] = users.get(uid.group(1), uid.group(1)) if uid else (users.get('0', 'root') if m else '')
        cg = RE_CGROUP.search(rest)
        if cg:
            row['cgroup'] = cg.group(1)[:200]
        tm = RE_TIMER.search(rest)
        if tm:
            row['timer'] = tm.group(1)[:60]
    if row is not None:
        yield row


def parse_netstat(lines, users=None):
    """`netstat -neopa` (with or without -W): the internet sockets, then the unix ones; a generator."""
    users = users or {}
    section = ''
    for line in lines:
        if line.startswith('Active '):
            section = 'unix' if 'UNIX' in line else ('inet' if 'Internet' in line else '')
            continue
        parts = line.split()
        if not parts or parts[0] in ('Proto',):
            continue
        if section == 'inet' and len(parts) >= 5 and parts[1].isdigit():
            has_state = len(parts) > 5 and parts[5] in NETSTAT_STATES
            row = _row(parts[0][:-1] if parts[0] in ('tcp6', 'udp6', 'raw6', 'sctp6') else parts[0], parts[5] if has_state else 'UNCONN', parts[3], parts[4], parts[1], parts[2])
            tail = parts[6:] if has_state else parts[5:]
            if tail:
                row['user'] = users.get(tail[0], tail[0])
            if len(tail) > 2:
                m = RE_NETSTAT_PROG.match(' '.join(tail[2:]))
                if m:
                    row['pid'], row['process'], row['procs'] = m.group(1), m.group(2).strip().split(':')[0], 1
            yield row
        elif section == 'unix' and parts[0] == 'unix':
            m = re.match(r'^unix\s+\d+\s+\[([^\]]*)\]\s+(\S+)\s+(.*)$', line)
            if not m:
                continue
            rest = m.group(3).split()
            state = '' if (rest and rest[0].isdigit()) else (rest.pop(0) if rest else '')
            row = _row({'STREAM': 'u_str', 'DGRAM': 'u_dgr', 'SEQPACKET': 'u_seq'}.get(m.group(2), 'unix'), state or ('LISTEN' if 'ACC' in m.group(1) else 'UNCONN'), '', '')
            if len(rest) > 1 and '/' in rest[1]:
                pid, _, name = rest[1].partition('/')
                if pid.isdigit():
                    row['pid'], row['process'], row['procs'] = pid, name, 1
            row['laddr'] = rest[2] if len(rest) > 2 else '*'
            row['paddr'] = '*'
            yield row


def passwd_users(root):
    """{uid: name} of etc/passwd (names only: the file holds no secret, and no other field is read)."""
    out = {}
    try:
        with reportfs.open(os.path.join(root, 'etc', 'passwd'), 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                p = line.split(':')
                if len(p) > 2 and p[2].isdigit():
                    out.setdefault(p[2], p[0])
    except OSError:
        pass
    return out


def source_of(root):
    """(path, 'ss' or 'netstat') of the capture to read, or (None, None)."""
    candidates = [SS_FIRST]
    try:
        candidates += sorted('sos_commands/networking/' + n for n in reportfs.listdir(os.path.join(root, 'sos_commands', 'networking')) if n.startswith('ss_') and 'sos_commands/networking/' + n != SS_FIRST)
    except OSError:
        pass
    for rel in candidates:
        p = os.path.join(root, rel)
        if reportfs.isfile(p) and reportfs.getsize(p) > 0:
            with open_text(p) as f:
                if f.readline().startswith('Netid'):
                    return rel, 'ss'
    for rel in NETSTAT_SOURCES:
        p = os.path.join(root, rel)
        if reportfs.isfile(p) and reportfs.getsize(p) > 0:
            return rel, 'netstat'
    return None, None


def sockets(directory):
    """(rows generator, the capture's relative path, its tool) - the stream every reader of the capture shares
    (this page and the Security > Firewall & Exposure checks)."""
    root = report_root(directory)
    rel, tool = source_of(root)
    if not rel:
        return iter(()), None, None
    users = passwd_users(root)

    def rows():
        with open_text(os.path.join(root, rel)) as f:
            yield from (parse_ss if tool == 'ss' else parse_netstat)(f, users)
    return rows(), rel, tool


def _top(counter, limit=TOP):
    ranked = sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0])))
    rows = [{'name': str(k), 'count': v} for k, v in ranked[:limit]]
    other = sum(v for _, v in ranked[limit:])
    if other:
        rows.append({'name': f'{len(ranked) - limit} more', 'count': other, 'other': True, 'role': 'other'})
    return rows


def listeners_of(rows):
    """The listening internet sockets, one per protocol / port / process: [{proto, port, addrs, wildcard, process, pid, user}]."""
    out = {}
    for r in rows:
        if r['proto'] not in INET or not r['lport'] or not (r['state'] == 'LISTEN' or (r['state'] == 'UNCONN' and r['proto'] != 'tcp' and is_wildcard(r['paddr']))):
            continue
        key = (r['proto'], r['lport'], r['process'])
        e = out.setdefault(key, {'proto': r['proto'], 'port': r['lport'], 'addrs': [], 'wildcard': False, 'loopback_only': True, 'process': r['process'], 'pid': r['pid'], 'user': r['user']})
        if r['laddr'] not in e['addrs'] and len(e['addrs']) < 8:
            e['addrs'].append(r['laddr'])
        e['wildcard'] = e['wildcard'] or is_wildcard(r['laddr'])
        e['loopback_only'] = e['loopback_only'] and is_loopback(r['laddr'])
    return sorted(out.values(), key=lambda e: (_port(e['port']) or 0, e['proto'], e['process']))


def parse(directory):
    stream, rel, tool = sockets(directory)
    if not rel:
        return {'rows': [], 'summary': None, 'source': '', 'findings': [no_data('No socket listing in this report', LOOKED, 'sos ran without the networking plugin, or ss and netstat were not installed')]}
    inet, other = [], []
    states, protos, procs, remotes, inbound_from = {}, {}, {}, {}, {}
    listen_rows, connected = [], []
    total = n_inet = 0
    for r in stream:
        total += 1
        protos[r['proto']] = protos.get(r['proto'], 0) + 1
        if r['proto'] in INET:
            n_inet += 1
            states[r['state']] = states.get(r['state'], 0) + 1
            if r['process']:
                procs[r['process']] = procs.get(r['process'], 0) + 1
            if r['state'] in ('LISTEN', 'UNCONN'):
                listen_rows.append(r)
            elif r['paddr'] and not is_wildcard(r['paddr']):
                connected.append((r['state'], r['laddr'], r['lport'], r['paddr'], r['pport'], r['process'], r['pid']))
            if len(inet) < ROWS_MAX:
                inet.append(r)
        elif len(other) < ROWS_MAX:
            other.append(r)
    rows = (inet + other)[:ROWS_MAX]
    listeners = listeners_of(listen_rows)
    listen_ports = {(e['proto'], e['port']) for e in listeners}
    outgoing = []
    for state, laddr, lport, paddr, pport, process, pid in connected:
        if is_loopback(paddr):
            continue
        remotes[paddr] = remotes.get(paddr, 0) + 1
        if ('tcp', lport) in listen_ports or ('sctp', lport) in listen_ports:
            inbound_from[paddr] = inbound_from.get(paddr, 0) + 1
        elif state not in ('TIME_WAIT',):
            outgoing.append((paddr, pport, process, pid))
    for r in rows:   # the direction the page filters and shows: a connection on a port this host listens on came in
        if r['proto'] in INET and r['state'] not in ('LISTEN', 'UNCONN') and r['paddr'] and not is_wildcard(r['paddr']):
            r['dir'] = 'in' if (r['proto'], r['lport']) in listen_ports else 'out'
    summary = {
        'total': total, 'inet': n_inet, 'shown': len(rows), 'tool': tool,
        'states': [{'state': k, 'count': v, 'role': STATE_ROLES.get(k, 'cat6')} for k, v in sorted(states.items(), key=lambda kv: -kv[1])],
        'protocols': sorted(protos.items(), key=lambda kv: -kv[1]),
        'processes': _top(procs), 'remotes': _top(remotes),
        'listening': [{'name': f"{e['port']}/{e['proto']}", 'key': e['port'], 'count': sum(1 for r in connected if r[2] == e['port']), 'process': e['process'], 'addrs': ', '.join(e['addrs']),
                       'wildcard': e['wildcard'], 'role': 'warn' if e['wildcard'] and _port(e['port']) in RISKY_PORTS else ('ok' if e['wildcard'] else 'other')} for e in listeners][:24],
        'listeners': len(listeners),
    }
    out = {'rows': rows, 'summary': summary, 'source': rel}
    out['findings'] = findings_for(summary, listeners, states, inbound_from, outgoing, procs_in_state(connected), rel)
    return out


def procs_in_state(connected):
    """{state: {process: count}} of the connected sockets, for the findings that name who holds them."""
    out = {}
    for state, _la, _lp, _pa, _pp, process, _pid in connected:
        d = out.setdefault(state, {})
        d[process or '?'] = d.get(process or '?', 0) + 1
    return out


def exposed(listeners):
    """(the listeners on every interface, those of them on a port that should not be reachable)."""
    wide = [e for e in listeners if e['wildcard']]
    return wide, [e for e in wide if _port(e['port']) in RISKY_PORTS]


def _names(entries, n=6):
    names = [f"{e['process'] or '?'} {e['port']}/{e['proto']}" for e in entries]
    return ', '.join(names[:n]) + (' …' if len(names) > n else '')


def findings_for(summary, listeners, states, inbound_from, outgoing, by_state, rel):
    out = []
    wide, risky = exposed(listeners)
    if risky:
        out.append(finding('warn', f"{len(risky)} service{'s' if len(risky) != 1 else ''} that should not be reachable listen{'s' if len(risky) == 1 else ''} on every interface",
                           '; '.join(f"{e['process'] or '?'} on {e['port']}/{e['proto']}: {RISKY_PORTS[_port(e['port'])][1]}" for e in risky[:6]) + '. Bind it to one address or close the port in the firewall.',
                           tab='security', sub_tab='sec_firewall', query='F4', count=len(risky)))
    if wide:
        out.append(finding('info', f"{len(wide)} of {len(listeners)} listening service{'s' if len(listeners) != 1 else ''} answer on every interface (0.0.0.0, :: or *)", _names(wide) + '; expected for a public service - the firewall decides what reaches them (Security > Firewall & Exposure)',
                           tab='security', sub_tab='sec_firewall', count=len(wide)))
    for state, limit, why in (('CLOSE_WAIT', CLOSE_WAIT_WARN, 'the peer closed and the process has not: sockets that are never closed leak file descriptors'),
                              ('SYN_RECV', SYN_RECV_WARN, 'half-open connections waiting for the last ACK: a full accept backlog or a SYN flood')):
        n = states.get(state, 0)
        if n >= limit:
            top = sorted((by_state.get(state) or {}).items(), key=lambda kv: -kv[1])[:3]
            out.append(finding('warn', f"{human_count(n)} sockets in {state}", why + ('; held by ' + ', '.join(f"{p} ({c})" for p, c in top) if top else ''), tab='network', sub_tab='network_connections', query=state, count=n))
    suspect = [(a, p, proc, pid) for a, p, proc, pid in outgoing if _port(p) in SUSPECT_PORTS]
    if suspect:
        out.append(finding('warn', f"{len(suspect)} outgoing connection{'s' if len(suspect) != 1 else ''} to a port malware is known for",
                           '; '.join(f"{proc or '?'} (pid {pid or '?'}) to {a}:{p}: {SUSPECT_PORTS[_port(p)]}" for a, p, proc, pid in suspect[:5]) + '. A port is a hint, not proof: check the process.',
                           tab='network', sub_tab='network_connections', query=suspect[0][0], count=len(suspect)))
    uncommon = [(a, p, proc, pid) for a, p, proc, pid in outgoing if _port(p) is not None and _port(p) not in COMMON_PORTS and _port(p) not in SUSPECT_PORTS]
    if uncommon:
        seen = []
        for a, p, proc, _pid in uncommon:
            label = f"{proc or '?'} to {a}:{p}"
            if label not in seen:
                seen.append(label)
        out.append(finding('info', f"{len(uncommon)} outgoing connection{'s' if len(uncommon) != 1 else ''} to a port that is not a common service's", ', '.join(seen[:5]) + (' …' if len(seen) > 5 else ''),
                           tab='network', sub_tab='network_connections', query=uncommon[0][0], count=len(uncommon)))
    crowd = sorted(((a, n) for a, n in inbound_from.items() if n >= ONE_REMOTE_WARN), key=lambda kv: -kv[1])
    if crowd:
        out.append(finding('warn', f"{human_count(crowd[0][1])} connections from one remote address ({crowd[0][0]})",
                           ', '.join(f"{a}: {n}" for a, n in crowd[:4]) + '; a client that does not reuse connections, a proxy in front of many clients, or a flood',
                           tab='network', sub_tab='network_connections', query=crowd[0][0], count=crowd[0][1]))
    est = states.get('ESTABLISHED', 0)
    out.append(finding('info', f"{human_count(summary['inet'])} internet sockets, {human_count(summary['total'] - summary['inet'])} others",
                       f"{est} established, {len(listeners)} listening; read from {rel}" + (f"; the table holds the first {human_count(summary['shown'])}" if summary['shown'] < summary['total'] else '')))
    if not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', f"No pile of half-closed or half-open sockets, no connection to a port malware is known for, no crowd from one address among {human_count(summary['inet'])} internet sockets"))
    return sort_findings(out)
