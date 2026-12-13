"""Security > Firewall & Exposure of a sosreport: what stands between the network and the host's services
(checks F1, F2, F4, F5, F6; that services listen on every interface is a fact of Network > Connections, not a check).

Read: firewalld (sos_commands/firewalld/firewall-cmd_--state and --list-all-zones), the rule sets
(sos_commands/firewall_tables/nft_-a_list_ruleset, iptables_-vnxL, iptables_-t_filter_-nvL), the socket listing
(ss / netstat, through Network > Connections' reader) for what listens on every interface, sysctl -a for the
kernel's network settings, `ip -d link` for promiscuous interfaces.

Not judged: whether an open port is meant to be open (the page lists them; the site decides), rules of a cloud
security group or an upstream firewall (not on the host), traffic (a sosreport holds none)."""
import re

from parsers.sosreport import network_connections as nc

from . import _seccheck as sc
from .sec_persistence import processes

SUB = 'sec_firewall'
PAGE = sc.checks_page(SUB, 'Firewall & Exposure checks')
FW_STATE = 'sos_commands/firewalld/firewall-cmd_--state'
FW_ZONES = 'sos_commands/firewalld/firewall-cmd_--list-all-zones'
NFT = ('sos_commands/firewall_tables/nft_-a_list_ruleset', 'sos_commands/firewall_tables/nft_list_ruleset', 'sos_commands/nftables/nft_list_ruleset')
IPTABLES = ('sos_commands/firewall_tables/iptables_-vnxL', 'sos_commands/firewall_tables/iptables_-t_filter_-nvL', 'sos_commands/networking/iptables_-vnxL', 'sos_commands/networking/iptables_-t_filter_-nvL')
LOOKED_FW = [FW_STATE, FW_ZONES, NFT[0], IPTABLES[0]]
LINKS = ('sos_commands/networking/ip_-d_link', 'sos_commands/networking/ip_-s_-d_link', 'sos_commands/networking/ip_link', 'ip_link')
CONNECTIONS = {'label': 'Open connections', 'tab': 'network', 'sub_tab': 'network_connections', 'query': 'filters=state=LISTEN', 'title': 'Network > Connections, the listening sockets'}
ACTIONS = {'F4': [CONNECTIONS]}
RE_ZONE = re.compile(r'^(\S+)(?: \((.*)\))?\s*$')
RE_NFT_CHAIN = re.compile(r'^\s*chain (\S+) \{')
RE_NFT_HOOK = re.compile(r'type filter hook input .*?policy (\w+)')
RE_IPT_CHAIN = re.compile(r'^Chain (\S+) \(policy (\w+)')
RE_LINK = re.compile(r'^\d+: (\S+?)(?:@\S+)?: <([^>]*)>(.*)$')


def firewalld(report, procs):
    """{'running': True / False / None, 'zones': [(name, active, target, interfaces)]} from firewalld's captures."""
    running = None
    state = report.text(FW_STATE, 200).strip().lower()
    if state:
        running = state.startswith('running')
    zones, zone = [], None
    for line in report.lines(FW_ZONES):
        if line and not line[0].isspace():
            m = RE_ZONE.match(line)
            zone = {'name': m.group(1), 'active': 'active' in (m.group(2) or ''), 'target': '', 'interfaces': '', 'sources': ''} if m else None
            if zone:
                zones.append(zone)
        elif zone is not None:
            key, _, value = line.strip().partition(':')
            if key in ('target', 'interfaces', 'sources'):
                zone[key] = value.strip()
    if running is None and zones:
        running = True                      # firewall-cmd only answers with zones when the daemon runs
    if running is None and procs is not None and report.has(FW_ZONES):
        running = any('firewalld' in (p.get('COMMAND') or '') for p in procs)
    return {'running': running, 'zones': zones}


def nft_inputs(report):
    """[(chain, policy, has a drop or reject rule)] of the nftables chains hooked on input; None without a capture."""
    rel = report.first(*NFT)
    if not rel:
        return None, None
    chains, chain = [], None
    for line in report.lines(rel):
        m = RE_NFT_CHAIN.match(line)
        if m:
            chain = {'name': m.group(1), 'policy': None, 'drops': False}
            continue
        if chain is None:
            continue
        h = RE_NFT_HOOK.search(line)
        if h:
            chain['policy'] = h.group(1)
            chains.append(chain)
        elif chain['policy'] and re.search(r'\b(drop|reject)\b', line):
            chain['drops'] = True
        if line.strip() == '}':
            chain = None
    return [(c['name'], c['policy'], c['drops']) for c in chains], rel


def iptables_input(report):
    """(policy of INPUT, its rules, whether one drops or rejects) from iptables -L; None without a capture."""
    rel = report.first(*IPTABLES)
    if not rel:
        return None, None
    policy, rules, drops, inside = None, 0, False, False
    for line in report.lines(rel):
        m = RE_IPT_CHAIN.match(line)
        if line.startswith('Chain '):
            inside = bool(m) and m.group(1) == 'INPUT'
            if inside:
                policy = m.group(2)
            continue
        if inside and line.strip() and not line.lstrip().startswith('pkts'):
            rules += 1
            if ' DROP ' in line or ' REJECT ' in line:
                drops = True
    return (policy, rules, drops) if policy else None, rel


def evaluate(directory):
    report = sc.Report(directory)
    out = []
    procs, _ps = processes(report)
    fw = firewalld(report, procs)
    nft, nft_rel = nft_inputs(report)
    ipt, ipt_rel = iptables_input(report)
    read = [x for x in ((FW_STATE if report.has(FW_STATE) else FW_ZONES if report.has(FW_ZONES) else None), nft_rel, ipt_rel) if x]
    if fw['running'] is None and nft is None and ipt is None and not ipt_rel:
        out += [sc.missing(c, 'No firewall state in this sosreport', LOOKED_FW, 'sos ran without the firewalld and firewall_tables plugins') for c in ('F1', 'F2')]
    else:
        has_rules = bool(nft) or bool(ipt and (ipt[1] or ipt[0] != 'ACCEPT'))
        none_active = fw['running'] is not True and not has_rules
        note = ', '.join(x for x in ('firewalld ' + ('is running' if fw['running'] else 'is not running') if fw['running'] is not None else '',
                                      f"{len(nft)} nftables input chain{'s' if len(nft) != 1 else ''}" if nft is not None else '',
                                      f"iptables INPUT policy {ipt[0]} with {ipt[1]} rule{'s' if ipt[1] != 1 else ''}" if ipt else '') if x)
        if none_active and fw['running'] is None and nft is None:
            # only an iptables listing without rules: on an nftables host that says nothing about nft's own rules
            out.append(sc.judged('F1', [sc.item('iptables', 'the INPUT chain accepts everything and has no rule', kind='Firewall', where=ipt_rel)], note + f"; read from {', '.join(read)}"))
        else:
            out.append(sc.judged('F1', [sc.item('firewall', 'firewalld is not running and no rule set filters incoming packets', kind='Firewall', where=', '.join(read))] if none_active else [], note))
        if none_active:
            out.append(sc.not_applicable('F2', 'no firewall is active (F1)'))
        else:
            items = []
            if fw['running']:
                for z in fw['zones']:
                    if z['active'] and (z['target'].upper() == 'ACCEPT' or z['name'] == 'trusted'):
                        items.append(sc.item(z['name'], f"an active zone that accepts every packet (target {z['target'] or 'ACCEPT'}) on {z['interfaces'] or z['sources'] or 'its interfaces'}", kind='firewalld zone', where=FW_ZONES))
            else:
                for name, policy, drops in nft or []:
                    if policy == 'accept' and not drops:
                        items.append(sc.item(name, 'an input chain with the policy accept and no rule that drops or rejects', kind='nftables chain', where=nft_rel))
                if not nft and ipt and ipt[0] == 'ACCEPT' and not ipt[2]:
                    items.append(sc.item('INPUT', f"the policy is ACCEPT and none of its {ipt[1]} rules drops or rejects", kind='iptables chain', where=ipt_rel))
            out.append(sc.judged('F2', items, note))

    stream, rel, _tool = nc.sockets(directory)
    if not rel:
        out.append(sc.missing('F4', 'No socket listing in this sosreport', nc.LOOKED, 'sos ran without the networking plugin'))
    else:
        listeners = nc.listeners_of(r for r in stream if r['state'] in ('LISTEN', 'UNCONN'))
        wide, risky = nc.exposed(listeners)
        link = lambda e: sc._kinds.link(f"{e['process'] or 'no process named'} on {e['port']}/{e['proto']}", 'network_connections', tab='network', query=f"filters=local=:{e['port']}", title='Network > Connections, the sockets on this port')   # noqa: E731
        note = f"{len(listeners)} listening sockets in {rel}, {len(wide)} on every interface"
        out.append(sc.judged('F4', [sc.item(f"{e['process'] or '?'} {e['port']}/{e['proto']}", f"{nc.RISKY_PORTS[int(e['port'])][0]}: {nc.RISKY_PORTS[int(e['port'])][1]}, on {', '.join(e['addrs'])}", kind='Service', where=rel, link=link(e)) for e in risky], note))

    sysctl = report.first('sos_commands/kernel/sysctl_-a')
    wanted = {'net.ipv4.conf.all.accept_source_route': ('0', 'packets that choose their own route are accepted'), 'net.ipv4.tcp_syncookies': ('1', 'SYN cookies are off: a SYN flood fills the backlog')}
    seen = {}
    if sysctl:
        for line in report.lines(sysctl):
            key, _, value = line.partition('=')
            if key.strip() in wanted:
                seen[key.strip()] = value.strip()
    if not seen:
        out.append(sc.missing('F5', 'No kernel network settings in this sosreport', ['sos_commands/kernel/sysctl_-a'], 'sos ran without the kernel plugin'))
    else:
        out.append(sc.judged('F5', [sc.item(k, f"{v}: {wanted[k][1]}", kind='Kernel setting', where=sysctl) for k, v in sorted(seen.items()) if v != wanted[k][0]], ', '.join(f"{k} = {v}" for k, v in sorted(seen.items()))))

    links = report.first(*LINKS)
    if not links:
        out.append(sc.missing('F6', 'No interface listing in this sosreport', list(LINKS[:2]), 'sos ran without the networking plugin'))
    else:
        items, n = [], 0
        for line in report.lines(links):
            m = RE_LINK.match(line)
            if not m:
                continue
            n += 1
            if 'PROMISC' in m.group(2).split(',') and ' master ' not in m.group(3):
                items.append(sc.item(m.group(1), 'the PROMISC flag is set: the interface receives every frame on the wire', kind='Interface', where=links))
        out.append(sc.judged('F6', items, f"{n} interfaces in {links}"))
    return out


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
