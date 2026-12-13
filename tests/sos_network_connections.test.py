#!/usr/bin/env python3
"""
Network > Connections of a sosreport (backend/parsers/sosreport/network_connections.py, the template
tabs/sosreport_network_connections.html), on made-up captures and on the mock sosreport
(tests/fixtures/diagnostics-mock), through the real Flask blueprint:

 1. Endpoints: IPv4, bracketed IPv6, the old `:::22` and `::ffff:` forms, `*:80`, an address with %interface, a
    wildcard peer.
 2. `ss -peaonmi`: the header, internet sockets with users:(("name",pid=..,fd=..)), several processes on one socket,
    uid: mapped through etc/passwd (root when ss prints none), the timer and the cgroup, the indented -m / -i lines
    kept as the socket's details (bounded), unix sockets ("path inode" on both sides), netlink; the states by their
    kernel names (ESTAB -> ESTABLISHED, TIME-WAIT -> TIME_WAIT ...).
 3. `netstat -W -neopa`: TCP with its state, UDP without one, tcp6, a program name with spaces, the unix section.
 4. The capture that is read: ss_-peaonmi first, any other ss capture with the Netid header, then netstat (with -W,
    without it, the root link); none -> the missing-data finding that names the files looked for, never a GOOD.
 5. The summary and the Findings on the planted mock: by state, the top processes and remote addresses, the
    listening ports; services on every interface (info) and the ones that should not be reachable (warn, linked to
    Security > Firewall & Exposure), CLOSE_WAIT and SYN_RECV piles, a connection to a port malware is known for,
    uncommon ports (info), many connections from one address; the quiet mock: no warning, the GOOD line.
 6. A large listing: the page holds at most ROWS_MAX rows (internet sockets first) while the summary counts all; the
    file is read as a stream.
 7. The page through /load_tab: the Findings strip, the four chart canvases with a text alternative each and the
    same numbers as tables, the shared filter bar (search, state, protocol, process, local, remote), the shared table
    and pager; no markup built from report content; the Network group page lists the tab's findings.

Needs the backend venv (Flask); run-all.sh picks it up as a .test.py. Every address is a documentation one.
"""
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
MOCK = os.path.join(HERE, "fixtures", "diagnostics-mock")
sys.path.insert(0, BACKEND)
sys.path.insert(0, MOCK)

from flask import Flask  # noqa: E402

import log_viewer as lv  # noqa: E402
import mock_sosreport  # noqa: E402
from parsers.sosreport import network, network_connections as nc, processes  # noqa: E402

WORK = tempfile.mkdtemp(prefix="diag-connections-")
results = []


def check(label, ok, detail=""):
    results.append((label, bool(ok)))
    print(("  ok    " if ok else "  FAIL  ") + label + (f": {str(detail)[:900]}" if detail and not ok else ""))


def write(root, rel, body):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        f.write(body)


def client():
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "diagnostics-connections-test"
    return app.test_client()


def render(c, directory, tab, sub_tab=None):
    body = {"directory": directory, "report_type": "sosreport", "tab": tab}
    if sub_tab:
        body["sub_tab"] = sub_tab
    r = c.post("/load_tab", json=body)
    return r.status_code, (r.get_json() or {}).get("html", "")


SS = """Netid State      Recv-Q Send-Q  Local Address:Port    Peer Address:Port Process
nl    UNCONN     0      0                rtnl:kernel                *
u_str ESTAB      0      0      /run/dbus/system_bus_socket 21001            * 21000  users:(("dbus-broker",pid=820,fd=14))
udp   UNCONN     0      0        127.0.0.53%lo:53           0.0.0.0:*      users:(("systemd-resolve",pid=830,fd=13)) uid:193 ino:2001 sk:1 cgroup:/system.slice/systemd-resolved.service <->
tcp   LISTEN     0      128            0.0.0.0:22           0.0.0.0:*      users:(("sshd",pid=1001,fd=3)) ino:2002 sk:2 cgroup:/system.slice/sshd.service <->
tcp   LISTEN     0      128               [::]:22              [::]:*      users:(("sshd",pid=1001,fd=4)) ino:2003 sk:3 v6only:1 <->
tcp   LISTEN     0      511                  *:80                 *:*      users:(("httpd",pid=2301,fd=4),("httpd",pid=2305,fd=4),("httpd",pid=2306,fd=4)) ino:2004 sk:4 <->
tcp   ESTAB      0      36          192.0.2.10:22        192.0.2.77:51000  users:(("sshd",pid=7701,fd=4),("sshd",pid=7700,fd=4)) timer:(on,204ms,0) uid:1000 ino:2005 sk:5 <->
\t skmem:(r0,rb131072,t0,tb87040,f0,w0,o0,bl0,d0) ts sack cubic wscale:7,7 rto:204 rtt:1.2/0.6 mss:1448 cwnd:10
\t bytes_acked:4120 segs_out:31 segs_in:28 send 96.5Mbps
tcp   TIME-WAIT  0      0           192.0.2.10:80      203.0.113.9:40000  timer:(timewait,31sec,0) ino:0 sk:6
tcp   CLOSE-WAIT 1      0       [2001:db8::10]:443  [2001:db8::77]:50100  users:(("httpd",pid=2305,fd=22)) uid:48 ino:2007 sk:7 <->
tcp   SYN-SENT   0      1           192.0.2.10:40222  198.51.100.9:4444   users:(("bash",pid=8802,fd=0)) uid:48 ino:2008 sk:8 <->
"""

NETSTAT = """Active Internet connections (servers and established)
Proto Recv-Q Send-Q Local Address           Foreign Address         State       User       Inode      PID/Program name     Timer
tcp        0      0 0.0.0.0:22              0.0.0.0:*               LISTEN      0          2002       1001/sshd            off (0.00/0/0)
tcp        0      0 192.0.2.10:22           192.0.2.77:51000        ESTABLISHED 0          2005       7701/sshd: user [priv]  keepalive (6000.00/0/0)
tcp6       0      0 :::80                   :::*                    LISTEN      0          2004       2301/httpd           off (0.00/0/0)
tcp        0      0 192.0.2.10:80           203.0.113.9:40000       TIME_WAIT   0          0          -                    timewait (31.00/0/0)
udp        0      0 127.0.0.1:323           0.0.0.0:*                           994        2010       812/chronyd          off (0.00/0/0)
Active UNIX domain sockets (servers and established)
Proto RefCnt Flags       Type       State         I-Node   PID/Program name     Path
unix  2      [ ACC ]     STREAM     LISTENING     18325    1/systemd            /run/systemd/journal/stdout
unix  2      [ ]         DGRAM                    18007    812/chronyd          /run/chrony/chronyd.sock
"""
USERS = {"0": "root", "48": "apache", "193": "systemd-resolve", "994": "chrony", "1000": "user"}


try:
    print("endpoints")
    cases = {"192.0.2.10:443": ("192.0.2.10", "443"), "[::1]:25": ("::1", "25"), ":::22": ("::", "22"), "::ffff:192.0.2.9:80": ("::ffff:192.0.2.9", "80"), "*:80": ("*", "80"),
             "127.0.0.53%lo:53": ("127.0.0.53%lo", "53"), "0.0.0.0:*": ("0.0.0.0", "*"), "[fe80::1%eth0]:546": ("fe80::1%eth0", "546"), "rtnl:kernel": ("rtnl", "kernel"), "*": ("*", "")}
    got = {k: nc.split_endpoint(k) for k in cases}
    check("1. an endpoint splits into its address and port in every form ss and netstat print", got == cases, got)
    check("1. the wildcard and loopback addresses are told apart from an interface's", all(nc.is_wildcard(a) for a in ("0.0.0.0", "::", "*")) and not nc.is_wildcard("192.0.2.10")
          and nc.is_loopback("127.0.0.53%lo") and nc.is_loopback("::1") and not nc.is_loopback("192.0.2.10"))

    print("ss")
    rows = list(nc.parse_ss(SS.splitlines(), USERS))
    by = {}
    for r in rows:
        by.setdefault((r["proto"], r["state"], r["lport"]), r)       # the first of two listeners on a port (0.0.0.0 before ::)
    check("2. ss: every socket line is a row, the header and the detail lines are not", len(rows) == 10, len(rows))
    check("2. ss: the states read by their kernel names", [r["state"] for r in rows] == ["UNCONN", "ESTABLISHED", "UNCONN", "LISTEN", "LISTEN", "LISTEN", "ESTABLISHED", "TIME_WAIT", "CLOSE_WAIT", "SYN_SENT"], [r["state"] for r in rows])
    est = by[("tcp", "ESTABLISHED", "22")]
    check("2. ss: an established socket has its two endpoints, the first process, how many share it, the user by uid, the timer and ss's details",
          (est["laddr"], est["paddr"], est["pport"], est["process"], est["pid"], est["procs"], est["user"], est["timer"]) == ("192.0.2.10", "192.0.2.77", "51000", "sshd", "7701", 2, "user", "on,204ms,0")
          and est["info"].startswith("skmem:(r0") and "send 96.5Mbps" in est["info"] and est["sendq"] == "36", est)
    check("2. ss: a socket without uid: is root's; a listener keeps its cgroup; three processes on one socket are counted",
          by[("tcp", "LISTEN", "22")]["user"] == "root" and by[("tcp", "LISTEN", "22")]["cgroup"] == "/system.slice/sshd.service" and by[("tcp", "LISTEN", "80")]["procs"] == 3 and by[("tcp", "LISTEN", "80")]["laddr"] == "*")
    check("2. ss: a socket without a process (TIME-WAIT) has none and no user; IPv6 endpoints lose their brackets",
          by[("tcp", "TIME_WAIT", "80")]["process"] == "" and by[("tcp", "TIME_WAIT", "80")]["user"] == "" and by[("tcp", "CLOSE_WAIT", "443")]["laddr"] == "2001:db8::10" and by[("tcp", "CLOSE_WAIT", "443")]["user"] == "apache")
    unix = [r for r in rows if r["proto"] == "u_str"][0]
    check("2. ss: a unix socket's path is its local address, with its process; a netlink socket is a row too",
          unix["laddr"] == "/run/dbus/system_bus_socket" and unix["process"] == "dbus-broker" and rows[0]["proto"] == "nl" and rows[0]["laddr"] == "rtnl", unix)
    long_info = SS + "".join("\t more:%d detail line with numbers and words to make it long enough\n" % i for i in range(40))
    check("2. ss: the detail lines kept per socket are bounded", max(len(r["info"]) for r in nc.parse_ss(long_info.splitlines(), USERS)) <= nc.INFO_MAX)

    print("netstat")
    nrows = list(nc.parse_netstat(NETSTAT.splitlines(), USERS))
    nby = {(r["proto"], r["state"], r["lport"]): r for r in nrows}
    check("3. netstat: TCP with its state, UDP without one (UNCONN), tcp6 as tcp, the unix section", sorted(nby) == sorted([("tcp", "LISTEN", "22"), ("tcp", "ESTABLISHED", "22"), ("tcp", "LISTEN", "80"), ("tcp", "TIME_WAIT", "80"),
                                                                                                                 ("udp", "UNCONN", "323"), ("u_str", "LISTEN", ""), ("u_dgr", "UNCONN", "")]), sorted(nby))
    e = nby[("tcp", "ESTABLISHED", "22")]
    check("3. netstat: the user by uid, the pid and the program (a title with spaces cut at its colon), the peer",
          (e["user"], e["pid"], e["process"], e["paddr"], e["pport"]) == ("root", "7701", "sshd", "192.0.2.77", "51000") and nby[("udp", "UNCONN", "323")]["user"] == "chrony" and nby[("udp", "UNCONN", "323")]["process"] == "chronyd"
          and nby[("tcp", "LISTEN", "80")]["laddr"] == "::" and nby[("tcp", "TIME_WAIT", "80")]["process"] == "", e)
    check("3. netstat: a unix socket has its path and its process", nby[("u_str", "LISTEN", "")]["laddr"] == "/run/systemd/journal/stdout" and nby[("u_str", "LISTEN", "")]["process"] == "systemd"
          and nby[("u_dgr", "UNCONN", "")]["laddr"] == "/run/chrony/chronyd.sock", nby[("u_dgr", "UNCONN", "")])

    print("the capture read")
    r1 = os.path.join(WORK, "r1")
    write(r1, "version.txt", "sosreport: 4.7.0\n")
    write(r1, "etc/passwd", "root:x:0:0::/root:/bin/bash\napache:x:48:48::/:/sbin/nologin\nuser:x:1000:1000::/home/user:/bin/bash\n")
    none = nc.parse(r1)
    check("4. no capture: the missing-data finding names the files looked for, no rows, no summary, never a GOOD",
          none["rows"] == [] and none["summary"] is None and len(none["findings"]) == 1 and none["findings"][0]["severity"] == "info" and "No socket listing" in none["findings"][0]["title"]
          and "ss_-peaonmi" in none["findings"][0]["detail"] and "netstat_-W_-neopa" in none["findings"][0]["detail"], none["findings"])
    write(r1, "sos_commands/networking/netstat_-neopa", NETSTAT)
    check("4. netstat alone (the old name, without -W) is read", nc.parse(r1)["source"] == "sos_commands/networking/netstat_-neopa" and nc.parse(r1)["summary"]["tool"] == "netstat" and nc.parse(r1)["summary"]["inet"] == 5)
    write(r1, "sos_commands/networking/ss_-tulnp", "\n".join(SS.splitlines()[:6]) + "\n")
    check("4. another ss capture with the Netid header is preferred to netstat", nc.parse(r1)["source"] == "sos_commands/networking/ss_-tulnp")
    write(r1, "sos_commands/networking/ss_-peaonmi", SS)
    full = nc.parse(r1)
    check("4. ss -peaonmi comes first; the uid of a socket is named through etc/passwd", full["source"] == "sos_commands/networking/ss_-peaonmi" and any(r["user"] == "apache" for r in full["rows"]))
    write(r1, "sos_commands/networking/ss_-peaonmi", "")
    check("4. an empty ss capture (ss failed) falls back to the next one", nc.parse(r1)["source"] == "sos_commands/networking/ss_-tulnp")
    write(r1, "sos_commands/networking/ss_-peaonmi", SS)
    check("4. the direction: a connection on a port this host listens on came in, any other went out",
          {(r["lport"], r.get("dir")) for r in full["rows"] if r["proto"] == "tcp" and r["state"] in ("ESTABLISHED", "SYN_SENT", "CLOSE_WAIT", "TIME_WAIT")} == {("22", "in"), ("80", "in"), ("443", "out"), ("40222", "out")},
          [(r["lport"], r.get("dir")) for r in full["rows"]])
    f1 = {f["title"]: f for f in full["findings"]}
    check("4. the findings of the small listing: the services on every interface (info), the connection to port 4444 (warn)",
          any(t.startswith("2 of 3 listening services answer on every interface") for t in f1) and any("to a port malware is known for" in t and f1[t]["severity"] == "warn" and "198.51.100.9:4444" in f1[t]["detail"] for t in f1), list(f1))

    print("the mock")
    planted, quiet = os.path.join(WORK, "planted"), os.path.join(WORK, "quiet")
    mock_sosreport.build(planted)
    mock_sosreport.build(quiet, quiet=True)
    p = nc.parse(planted)
    s = p["summary"]
    states = {x["state"]: x["count"] for x in s["states"]}
    check("5. planted: the sockets by state, every one counted", states.get("CLOSE_WAIT") == 60 and states.get("SYN_RECV") == 55 and states.get("ESTABLISHED", 0) > 120 and states.get("LISTEN", 0) >= 8 and s["inet"] == sum(states.values()), states)
    check("5. planted: the top processes and remote addresses, the rest summed; the listening ports with their process and the connections on each",
          s["processes"][0]["name"] == "httpd" and s["remotes"][0] == {"name": "203.0.113.200", "count": 120} and s["remotes"][-1].get("other") is True
          and any(l["name"] == "443/tcp" and l["process"] == "httpd" and l["count"] > 120 and l["wildcard"] for l in s["listening"]) and any(l["name"] == "9000/tcp" and not l["wildcard"] for l in s["listening"]), s["listening"][:4])
    titles = {f["title"]: f for f in p["findings"]}
    sev = lambda needle: next((f["severity"] for t, f in titles.items() if needle in t), None)   # noqa: E731
    check("5. planted findings: the exposed insecure services (warn, linked to Firewall & Exposure), every-interface listeners (info)",
          sev("that should not be reachable listen on every interface") == "warn" and sev("answer on every interface") == "info"
          and next(f for t, f in titles.items() if "should not be reachable" in t)["link"] == {"tab": "security", "sub_tab": "sec_firewall", "query": "F4"}, list(titles))
    check("5. planted findings: 60 CLOSE_WAIT named with the process that holds them, 55 SYN_RECV, both warnings",
          sev("60 sockets in CLOSE_WAIT") == "warn" and "example-worker (60)" in titles["60 sockets in CLOSE_WAIT"]["detail"] and sev("55 sockets in SYN_RECV") == "warn", list(titles))
    check("5. planted findings: the connections to ports malware is known for (bash to 4444, the miner to 3333), the uncommon ports (info), 120 connections from one address",
          sev("to a port malware is known for") == "warn" and "bash (pid 8802) to 203.0.113.66:4444" in next(f for t, f in titles.items() if "malware" in t)["detail"]
          and sev("not a common service's") == "info" and sev("120 connections from one remote address (203.0.113.200)") == "warn" and not any(f["severity"] == "good" for f in p["findings"]), list(titles))
    check("5. the mining pools' own ports (the set Security > Processes & Persistence P14 reads) are among the ports malware is known for: the planted connection to 14444 is named as a pool's; the shared ones keep their own reason",
          "example-cruncher (pid 8806) to 203.0.113.140:14444: a mining pool (stratum)" in next(f for t, f in titles.items() if "malware" in t)["detail"] and all(nc.SUSPECT_PORTS[port] == "a mining pool (stratum)" for port in nc.POOL_PORTS)
          and nc.SUSPECT_PORTS[4444] == "the default handler port of Metasploit" and not (nc.POOL_PORTS & nc.POOL_PORTS_SHARED) and not ({25, 80, 443, 8080} & (nc.POOL_PORTS | nc.POOL_PORTS_SHARED)), sorted(nc.POOL_PORTS))
    # a socket's "Open the process" opens System > Processes searched for its pid: the process must be a row there
    for label, directory, parsed in (("planted", planted, p), ("quiet", quiet, nc.parse(quiet))):
        listed = processes.parse(directory)
        named = {(r["pid"], r["process"]) for r in parsed["rows"] if r["pid"]}
        for capture in ("ps_auxwwwm", "ps_auxZww"):
            rows = listed[capture]["processes"]
            cmds = {str(x["PID"]): x["COMMAND"] for x in rows}
            gone = sorted(f"{name} pid {pid}" for pid, name in named if name[:15] not in cmds.get(str(pid), ""))
            orphans = sorted(f"{x['PID']} (parent {x['PPID']})" for x in rows if str(x.get("PPID") or "0") != "0" and str(x["PPID"]) not in cmds)
            check(f"5. {label}: each of the {len(named)} processes a socket names is a row of System > Processes ({capture}) under that name; the parents the listing names are rows too",
                  len(named) >= 8 and not gone and not orphans, gone + orphans)
    check("5. planted: the services Firewall & Exposure names on every interface are processes of the listing - redis-server, in.telnetd, in.tftpd (pid 3360, a child of pid 1, root)",
          sorted((str(x["PID"]), x["USER"], str(x.get("PPID")), x["COMMAND"]) for x in processes.parse(planted)["ps_auxwwwm"]["processes"] if str(x["PID"]) in ("3301", "3350", "3360"))
          == [("3301", "svcuser", "1", "/usr/bin/redis-server 0.0.0.0:6379"), ("3350", "root", "1", "/usr/sbin/in.telnetd -debug 23"), ("3360", "root", "1", "/usr/sbin/in.tftpd -l -s /var/lib/tftpboot")])
    q = nc.parse(quiet)
    check("5. quiet: no warning, the listeners as a fact, the GOOD line", not any(f["severity"] in ("bad", "warn") for f in q["findings"]) and any(f["severity"] == "good" for f in q["findings"])
          and any("answer on every interface" in f["title"] and f["severity"] == "info" for f in q["findings"]), [f["title"] for f in q["findings"]])
    os.remove(os.path.join(planted, "sos_commands/networking/ss_-peaonmi"))
    pn = nc.parse(planted)
    check("5. the same sockets from netstat give the same states and the same warnings",
          pn["summary"]["tool"] == "netstat" and {x["state"]: x["count"] for x in pn["summary"]["states"]} == states and {f["title"] for f in pn["findings"] if f["severity"] == "warn"} == {t for t, f in titles.items() if f["severity"] == "warn"},
          [f["title"] for f in pn["findings"]])
    mock_sosreport.build(planted)

    print("a large listing")
    big = os.path.join(WORK, "big")
    lines = [SS.splitlines()[0]] + [f"u_str ESTAB 0 0 /run/x{i} {i} * {i + 1} users:((\"daemon\",pid=5,fd={i}))" for i in range(300)]
    lines += [f"tcp   ESTAB  0 0 192.0.2.10:443 203.0.113.{i % 250}:{20000 + i} users:((\"httpd\",pid=2305,fd={i}))" for i in range(1500)] + ["tcp LISTEN 0 128 0.0.0.0:443 0.0.0.0:* users:((\"httpd\",pid=2301,fd=6))"]
    write(big, "sos_commands/networking/ss_-peaonmi", "\n".join(lines) + "\n")
    saved = nc.ROWS_MAX
    nc.ROWS_MAX = 200
    try:
        b = nc.parse(big)
    finally:
        nc.ROWS_MAX = saved
    check("6. the page holds at most ROWS_MAX rows, the internet sockets first; the summary counts every socket and the findings say what the table holds",
          len(b["rows"]) == 200 and all(r["proto"] == "tcp" for r in b["rows"]) and b["summary"]["total"] == 1801 and b["summary"]["inet"] == 1501 and b["summary"]["shown"] == 200
          and any("the table holds the first 200" in f["detail"] for f in b["findings"]), (len(b["rows"]), b["summary"]["total"]))
    stream, rel, tool = nc.sockets(big)
    check("6. the capture is read as a stream (a generator), a row at a time", hasattr(stream, "__next__") and next(stream)["proto"] == "u_str" and rel.endswith("ss_-peaonmi") and tool == "ss")

    print("the page")
    c = client()
    code, html = render(c, planted, "network", "network_connections")
    check("7. the planted mock renders (200) with the Findings strip first", code == 200 and html.find("ui-findings") < html.find("connections-charts") and "60 sockets in CLOSE_WAIT" in html, code)
    check("7. four chart cards, each canvas with a text alternative; the same numbers as tables",
          all(f'id="{i}"' in html for i in ("connStateChart", "connProcessChart", "connRemoteChart", "connListenChart")) and html.count('role="img" aria-label="') == 4
          and 'aria-label="Internet sockets by state: ESTABLISHED' in html and all(f'id="{i}"' in html for i in ("connStateTable", "connProcessTable", "connRemoteTable", "connListenTable"))
          and "The charts as tables" in html and "ALL INTERFACES" in html)
    check("7. the shared filter bar: the search, state, protocol and process selects, the local and remote fields; the shared table, pager and expand buttons",
          all(f'id="{i}"' in html for i in ("connSearch", "connState", "connProto", "connProcess", "connLocal", "connRemote", "connectionsTable", "connections-pager", "connPageSize"))
          and "data-ui-search" in html and 'class="ui-filterbar' in html and 'class="ui-table"' in html and "data-xrow-all" in html and 'class="ui-pagebar"' in html)
    check("7. the page builds no markup from report content and has no style of its own", "innerHTML" not in html and "<style" not in html and 'style="' not in html)
    code, html = render(c, quiet, "network", "network_connections")
    check("7. the quiet mock renders with its GOOD line and no warning badge in the strip", code == 200 and "ui-finding-good" in html and "ui-finding-warn" not in html and "ui-finding-bad" not in html)
    code, html = render(c, r1 + "-none", "network", "network_connections") if os.makedirs(r1 + "-none/sos_commands", exist_ok=True) is None else (0, "")
    check("7. a report without a socket listing: the Findings strip alone, no chart, no table", code == 200 and "No socket listing in this report" in html and "connStateChart" not in html and "connectionsTable" not in html)
    g = network.parse(planted)
    check("7. the Network group page lists the tab's findings, each linked", any(f["title"].startswith("network_connections: 60 sockets in CLOSE_WAIT") and f["link"]["sub_tab"] == "network_connections" for f in g["findings"]),
          [f["title"] for f in g["findings"]][:6])
    tabs = lv.PARSERS["sosreport"]["network"]["sub_tabs"]
    check("7. the tab is registered under Network as Connections", tabs.get("network_connections") == {"module": "parsers.sosreport.network_connections", "icon": "fas fa-ethernet", "label": "Connections"})
finally:
    shutil.rmtree(WORK, ignore_errors=True)

failed = [label for label, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
