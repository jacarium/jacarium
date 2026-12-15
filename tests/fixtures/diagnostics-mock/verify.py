#!/usr/bin/env python3
"""Check the generated mocks against the REAL Diagnostics backend (no app needed).

    backend/venv/bin/python tests/fixtures/diagnostics-mock/verify.py [--out DIR]

Builds a Flask app around backend/log_viewer.py (the blueprint the Diagnostics
page talks to), points it at out/<report>, and for every tab/sub-tab the page
offers: POST /get_tab_data (the parser's JSON) and POST /load_tab (the rendered
fragment). Then it asserts that each panel came back non-empty and that every
planted finding (README.md) is present in the parsed data. Finally it streams
the Log Viewer over the journal's date range the way the tab does.

Not a *.test.* file on purpose: it needs the generated out/ tree and is run by
hand after generate.py. Exit 0 = all checks passed.
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)

try:
    from flask import Flask
    import yaml
except ImportError:
    print("Run with the backend venv: backend/venv/bin/python tests/fixtures/diagnostics-mock/verify.py")
    sys.exit(1)

import log_viewer as lv  # noqa: E402

failures = []
passes = 0
# Tabs that answer 500 because of the PARSER, not the mock. Empty since the
# Security overview and the DPDK guard were added; kept so a regression is
# reported as "known" only when listed here deliberately.
KNOWN_PARSER_BUGS = set()
known = []


def check(label, ok, detail=""):
    global passes
    if ok:
        passes += 1
        print(f"  ok    {label}")
    else:
        failures.append(label)
        print(f"  FAIL  {label}" + (f": {detail}" if detail else ""))


def make_client():
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "verify"
    return app.test_client()


def walk_tabs(client, report_type, directory):
    """Every (tab, sub_tab) the page would offer, with parsed data and fragment status."""
    r = client.post("/get_tabs", json={"report_type": report_type, "directory": directory})
    check(f"{report_type}: /get_tabs answers 200", r.status_code == 200, r.get_data(as_text=True)[:200])
    results = {}
    for tab in r.get_json()["tabs"]:
        combos = [(tab["tab_name"], None)] + [(tab["tab_name"], st["tab_name"]) for st in tab["sub_tabs"]]
        for t, st in combos:
            key = st or t
            payload = {"report_type": report_type, "directory": directory, "tab": t, "sub_tab": st}
            d = client.post("/get_tab_data", json=payload)
            h = client.post("/load_tab", json=payload)
            data = d.get_json().get("data") if d.status_code == 200 else None
            results[key] = {"data": data, "data_status": d.status_code, "html_status": h.status_code,
                            "error": (d.get_json() or {}).get("error") if d.status_code != 200 else (h.get_json() or {}).get("error") if h.status_code != 200 else None,
                            "html_len": len((h.get_json() or {}).get("html", "")) if h.status_code == 200 else 0}
    return results


def check_tabs(report_type, res):
    for key, r in res.items():
        ok = r["data_status"] == 200 and r["html_status"] == 200
        label = f"{report_type} tab '{key}' parses and renders (data {r['data_status']}, html {r['html_status']}, {r['html_len']} chars)"
        if not ok and (report_type, key) in KNOWN_PARSER_BUGS:
            known.append(f"{report_type}/{key}: {r['error']}")
            print(f"  known {label}: {r['error']} (parser bug, see KNOWN_PARSER_BUGS)")
            continue
        check(label, ok, r["error"] or "")


def verify_sosreport(client, directory):
    print(f"\n== sosreport: {directory}")
    res = walk_tabs(client, "sosreport", directory)
    check_tabs("sosreport", res)
    d = {k: v["data"] for k, v in res.items()}

    sysd = d["system"] or {}
    check("System: hostname web-01.example.test", sysd.get("hostnamectl", {}).get("Static hostname") == "web-01.example.test")
    check("System: kernel 5.14.0-427.13.1.el9_4", "5.14.0-427.13.1.el9_4" in sysd.get("hostnamectl", {}).get("Kernel", ""))
    check("System: 8 CPUs from lscpu", sysd.get("cpuinfo", {}).get("CPU(s)") == "8")
    la = sysd.get("uptime", {}).get("load_average", {})
    check("System: high load average 18.42 on 8 CPUs (planted)", la.get("1min") == 18.42, str(la))
    fm = sysd.get("free_memory", {})
    check("System: memory nearly exhausted (available ~2.3 GiB of 31)", fm.get("total", 0) > 30 and fm.get("available", 99) < 3, str(fm))

    procs = (d["processes"] or {}).get("ps_auxwwwm", {}).get("processes", [])
    nthreads = sum(len(x.get("threads") or []) for x in procs)
    check(f"Processes: {len(procs)} processes from ps auxwwwm, {nthreads} threads attached to their process", len(procs) >= 18 and nthreads >= 3 and len(procs) + nthreads >= 25)
    check("Processes: example-worker pid 4311 at 88.6% CPU / 61.2% MEM (planted)",
          any(p["PID"] == "4311" and p["%CPU"] == "88.6" and p["%MEM"] == "61.2" for p in procs))
    of = d["open_files"] or {}
    check(f"Open Files: {of.get('counts', {}).get('rows')} open files of {of.get('counts', {}).get('processes')} processes from lsof, the tasks' lines left out",
          of.get("counts", {}).get("rows", 0) >= 1300 and of.get("counts", {}).get("processes") == 22 and of.get("counts", {}).get("task_lines") == 120, str(of.get("counts")))
    watchers = of.get("inotify") or {}
    check(f"Open Files > File watchers: {watchers.get('instances')} inotify instances of {watchers.get('process_count')} processes from lsof, the limits of sysctl -a",
          watchers.get("instances") == 115 and watchers.get("process_count") == 5 and watchers.get("max_user_instances") == 128 and watchers.get("max_user_watches") == 8192, str({k: watchers.get(k) for k in ("instances", "process_count", "max_user_instances", "max_user_watches")}))
    check("Open Files > File watchers: apache at 105 of 128 instances (example-cgi pid 5123), three log messages of a limit that was hit, about 7 702 watches in the kernel (planted)",
          [f["title"].replace("\u202f", " ") for f in of.get("findings", []) if f["severity"] == "warn"][1:] == ["1 user near the inotify watcher limit", "About 7 702 inotify watches in the kernel, 94% of one user's limit"]
          and [f["title"] for f in of.get("findings", []) if f["severity"] == "bad"][1:] == ["1 log message: the inotify watcher limit was reached", "2 log messages: the inotify watch limit was reached"],
          str([(f["severity"], f["title"]) for f in of.get("findings", [])]))
    check("Open Files: example-worker pid 4311 at 983 of 1024 descriptors, two deleted logs holding 6.7 GiB (planted)",
          [(f["severity"], f["title"]) for f in of.get("findings", [])][:1] == [("bad", "1 process near the open-files limit")] and [f["title"] for f in of.get("findings", []) if f["severity"] == "warn"][:1] == ["2 deleted files still open, holding 6.7 GiB on disk"],
          str([(f["severity"], f["title"]) for f in of.get("findings", [])]))
    zprocs = (d["processes"] or {}).get("ps_auxZww", {}).get("processes", [])
    check("Processes: ps auxZww carries SELinux labels (httpd_t)", any("httpd_t" in p.get("LABEL", "") for p in zprocs))

    pci = (d["pci_devices"] or {}).get("lspci", [])
    check(f"PCI Devices: {len(pci)} devices with class/vendor parsed", len(pci) >= 10 and all(dev.get("vendor_id") for dev in pci))

    dmi = (d["dmidecode"] or {}).get("dmidecode", [])
    psu = [e for e in dmi if e["type_lc"] == "system power supply"]
    # PSU2 says "Status: Present, Non-Critical" (dmidecode wording) -> WARN, not ERROR.
    check("System Information: 2 PSUs, PSU2 WARN (Non-Critical, planted)", len(psu) == 2 and psu[0]["status"] == "OK" and psu[1]["status"] == "WARN", str([e.get("status") for e in psu]))
    check("System Information: boot status OK, 2 of 4 DIMM slots populated",
          any(e["type_lc"] == "system boot information" and e["status"] == "OK" for e in dmi)
          and sum(1 for e in dmi if e["type_lc"] == "memory device" and e["summary_info"].get("Size")) == 2)

    sched = (d["sched_debug"] or {}).get("sched", {})
    percpu = sched.get("per_cpu", {})
    check(f"Scheduler Debug: {len(percpu)} CPUs parsed with runnable tasks", len(percpu) == 8 and all(c["tasks"] for c in percpu.values()))
    check("Scheduler Debug: example-worker running on cpu#3 with high wait time (planted)",
          any(t["name"] == "example-worker" and t["wait_time"] > 0.1 for t in percpu.get("3", {}).get("tasks", [])))

    units = (d["services"] or {}).get("systemctl", {}).get("units", [])
    names = {u["name"]: u for u in units}
    check(f"Services: {len(units)} units parsed", len(units) >= 20)
    check("Services: example-backup.service failed (planted)", names.get("example-backup.service", {}).get("active", "").startswith("failed"))
    check("Services: example-worker.service Tasks 4600 (limit: 5000) -> 92% (planted)", names.get("example-worker.service", {}).get("tasks") == "4600 (limit: 5000)")

    sj = {r["id"]: r for r in (d.get("scheduled_jobs") or {}).get("jobs", [])}
    sj_kinds = {}
    for r in sj.values():
        sj_kinds[r["kind"]] = sj_kinds.get(r["kind"], 0) + 1
    check(f"System > Scheduled Jobs: {len(sj)} rows - 14 cron, 3 anacron, 2 at, 10 systemd timers - a plain list with the command lines whole and no check or verdict",
          sj_kinds == {"Cron": 14, "Anacron": 3, "At": 2, "Systemd timer": 10} and sj.get("etc/cron.d/example-deploy:2", {}).get("command") == "/srv/deploy/bin/release.sh --env prod"
          and [x["title"] for x in sj.get("example-backup.timer", {}).get("sources", [])] == ["Timer unit", "Activated unit"] and "Persistent=true" in sj["example-backup.timer"]["sources"][0]["text"] and sj.get("etc/cron.d/sysupdate:2", {}).get("runs") == 14
          and not any(k in r for r in sj.values() for k in ("hits", "checks", "result", "severity")), str(sj_kinds))

    sev = lambda key: [(f["severity"], f["title"]) for f in (d.get(key) or {}).get("findings", [])]   # noqa: E731
    pk = d.get("packages") or {}
    check("System > Package Changes: example-worker upgraded 50 minutes before the report, a newer kernel installed and not booted, transaction 60 ended with an error code (planted)",
          sev("packages") == [("warn", "Transaction 60 ended with an error code"), ("info", "6 package changes in the 7 days before the report"), ("info", "A newer kernel is installed than the one running")]
          and pk["rows"][1]["package"] == "example-worker-3.2.1-4.example.x86_64" and pk["rows"][1]["action"] == "Upgraded" and len(pk["history"]) == 63, str(sev("packages")))
    check("System > Subscription & Repos: registered, the status Invalid, the release pinned to 9.4, Insights not registered, 3 of 5 repositories enabled (planted)",
          sev("subscription") == [("warn", "Subscription status is Invalid"), ("info", "Not registered with Red Hat Insights"), ("info", "The release is pinned to 9.4")]
          and (d["subscription"]["enabled"], len(d["subscription"]["repos"])) == (3, 5), str(sev("subscription")))
    cl = d.get("commands") or {}
    cl_rows = cl.get("rows") or []
    check("System > Command Line: 138 commands - sudo 13, su 3, pkexec 2, cron 115, audit 3, systemd-run 2 - newest first, 9 run as root through sudo, 6 refused or failed, "
          "2 command lines masked and the planted password nowhere in the data (planted)",
          [tuple(x) for x in cl.get("by_source", [])] == [("sudo", 13), ("su", 3), ("pkexec", 2), ("cron", 115), ("audit", 3), ("systemd-run", 2)] and len(cl_rows) == cl.get("total") == 138
          and cl_rows == sorted(cl_rows, key=lambda r: r["sort"], reverse=True)
          and sev("commands") == [("info", "138 commands in the logs"), ("info", "9 commands run as root through sudo"), ("info", "6 commands refused or failed")]
          and [r["command"] for r in cl_rows if r["masked"]] == ["/usr/bin/curl -s -u exuser01:<redacted> https://repo.example.com/api/v1/packages?token=<redacted>&arch=x86_64", "/usr/bin/mysql -u exampleapp -p<redacted> exampledb -e select 1"]
          and "EXAMPLE-not-a-real-password" not in json.dumps(cl), str((cl.get("by_source"), sev("commands"))))
    kd = d.get("kernel_kdump") or {}
    check("Kernel > Kdump: not operational (the service inactive, no crash kernel loaded), one dump of the crash before the last boot with its panic line (planted)",
          sev("kernel_kdump") == [("warn", "1 crash dump in /var/crash"), ("warn", "kdump is not operational")] and kd["reservation"]["size"] == "256 MiB"
          and kd["dmesgs"][0]["panic"] == "Kernel panic - not syncing: Fatal exception in interrupt", str(sev("kernel_kdump")))
    mp = d.get("disk_multipath") or {}
    check("Disk > Multipath: mpatha degraded with 2 of 4 paths failed, mpathb healthy, 2 failing-path messages of the kernel (planted)",
          sev("disk_multipath") == [("warn", "2 log messages of failing paths"), ("warn", "1 multipath map is degraded")]
          and [(m["name"], m["state"], m["failed"], len(m["paths"])) for m in mp["maps"]] == [("mpatha", "degraded", 2, 4), ("mpathb", "ok", 0, 4)], str(sev("disk_multipath")))
    # the crash's kernel log names a process: it is a row of the ps listing
    crash_pids = set(re.findall(r"PID: (\d+) Comm:", "\n".join(x["text"] for x in kd.get("dmesgs", []))))
    check(f"Kernel > Kdump: the process the crash log names (pid {', '.join(sorted(crash_pids))}) is a row of ps auxwwwm", crash_pids and crash_pids <= {p["PID"] for p in procs}, str(crash_pids))

    cst = d["cstates"] or {}
    check(f"C States: driver {cst.get('driver')!r}, {len(cst.get('cpus', {}))} CPUs, states {cst.get('state_names')}",
          cst.get("driver") == "intel_idle" and len(cst.get("cpus", {})) == 8 and cst.get("state_names", []) == ["POLL", "C1", "C1E", "C6"])

    ost = d["openstack"] or {}
    check("OpenStack: no rhosp-release -> tab renders N/A (host is not an overcloud node)", ost.get("rhosp_release") in ({}, None) and ost.get("hostnamectl"))

    lvm = (d["disk_lvm"] or {}).get("lvm", {})
    check("LVM: 2 VGs, 2 PVs, 7 LVs", (len(lvm.get("vgs", [])), len(lvm.get("pvs", [])), len(lvm.get("lvs", []))) == (2, 2, 7), str({k: len(v) for k, v in lvm.items()}))
    pool = next((lv for lv in lvm.get("lvs", []) if lv["LV"] == "pool00"), {})
    check("LVM: thin pool pool00 Data% 91.50 (planted)", pool.get("Data%") == "91.50", str(pool))

    df = (d["disk_usage"] or {}).get("df", {}).get("df", [])
    var = next((e for e in df if e.get("mounted") == "/var"), {})
    check("Disk Usage: /var at 94% (planted, red bar)", var.get("used_percent") == "94%", str(var))
    check("Disk Usage: / at 73% (yellow) and NFS /mnt/backup at 100%",
          any(e.get("mounted") == "/" and e.get("used_percent") == "73%" for e in df) and any(e.get("mounted") == "/mnt/backup" and e.get("used_percent") == "100%" for e in df))

    cg = (d["cgroups_cpu"] or {}).get("ps_auxwwwm", {})
    check("Control Groups CPU: cgroup v1 detected with system.slice tree", cg.get("cgroup_version") == 1 and "system.slice" in cg.get("cgroup_data", {}))
    worker_cg = cg.get("cgroup_data", {}).get("system.slice", {}).get("example-worker.service", {})
    check("Control Groups CPU: example-worker.service has a CFS quota (600000/100000 = 6 cores) and 3 processes",
          worker_cg.get("cpu.cfs_quota_us") == "600000" and len(worker_cg.get("_processes", [])) == 3, str({k: v for k, v in worker_cg.items() if k != "_processes"}))
    cgm = (d["cgroups_memory"] or {})
    mem_worker = cgm.get("ps_auxwwwm", {}).get("cgroup_data", {}).get("system.slice", {}).get("example-worker.service", {})
    check("Control Groups Memory: example-worker.service at ~97% of its 24 GiB limit (planted)",
          96 < mem_worker.get("memory.usage_percent", 0) < 98, str(mem_worker.get("memory.usage_percent")))

    net = (d["network_stats"] or {}).get("ip_info", {})
    check("Network Interface Statistics: lo, eth0, eth1, eth2 parsed (and the bond / bridge interfaces of Network Configuration)", {"lo", "eth0", "eth1", "eth2", "bond0", "bond1", "br-ex"} <= set(net), str(list(net)))
    check("Network Interface Statistics: eth1 RX errors 48213 / dropped 1203456, MTU 9000 (planted)",
          net.get("eth1", {}).get("RX", {}).get("errors") == 48213 and net.get("eth1", {}).get("RX", {}).get("dropped") == 1203456 and net.get("eth1", {}).get("MTU") == 9000)
    check("Network Interface Statistics: eth2 state DOWN", net.get("eth2", {}).get("State") == "DOWN")

    nc = d.get("network_config") or {}
    nc_bonds = nc.get("bonds") or {}
    nc_titles = {(f["severity"], f["title"]) for f in nc.get("findings") or []}
    check("Network Configuration: bond0 active-backup, primary eth3 down and eth4 active (planted failover); bond1 802.3ad aggregator 2",
          nc_bonds.get("bond0", {}).get("primary") == "eth3" and nc_bonds.get("bond0", {}).get("active") == "eth4" and (nc_bonds.get("bond1", {}).get("lacp") or {}).get("aggregator_id") == "2", str({k: (b.get("primary"), b.get("active")) for k, b in nc_bonds.items()}))
    check("Network Configuration: the planted markers (eth7 no slave, primary not active, eth5 MTU, eth2 not under br-ex) and the masked profile",
          ("bad", "bond1: the configured port eth7 is not a slave at runtime") in nc_titles and ("warn", "bond0: the primary eth3 is not the active slave") in nc_titles
          and ("warn", "eth5: profile MTU 9000, running 1500") in nc_titles and ("warn", "eth2: profile says port of br-ex, running standalone") in nc_titles
          and [p["name"] for p in nc.get("profiles") or [] if p.get("secrets_masked")] == ["Wi-Fi lab"], str(sorted(nc_titles)))
    check("Network Configuration: br-ex (OVS) over bond0 and br0 (Linux) with bond0.100; the PSK never in the data",
          {(b["name"], b["kind"]) for b in nc.get("bridges") or []} >= {("br-ex", "OVS"), ("br0", "Linux")} and "must-never-show" not in json.dumps(nc), str([(b["name"], b["kind"]) for b in nc.get("bridges") or []]))

    for sub, inner in (("sar_cpu", "all"), ("sar_memory", None), ("sar_network", "eth1"), ("sar_disk", "vdb")):
        sar = d[sub] or {}
        days = sorted(sar)
        ok = days == ["day_10", "day_11", "day_12"]
        if ok:
            day12 = sar["day_12"]
            series = day12 if inner is None else day12.get(inner, [])
            ok = len(series) >= 80
        check(f"SAR {sub}: three days (sar10-sar12), >=80 samples/day", ok, str(days))
    cpu12 = (d["sar_cpu"] or {}).get("day_12", {}).get("all", [])
    spike = [p for p in cpu12 if "09:00:01" <= p["time"] <= "11:00:01"]
    check("SAR CPU: 09:00-11:00 on day 12 is ~90% busy (planted)", spike and min(p["%usr"] for p in spike) > 60, str([p.get("%usr") for p in spike[:3]]))
    mem12 = (d["sar_memory"] or {}).get("day_12", [])
    check("SAR Memory: %memused climbs above 90 on day 12", any(p.get("%memused", 0) > 90 for p in mem12))
    disk12 = (d["sar_disk"] or {}).get("day_12", {}).get("vdb", [])
    check("SAR Disk: vdb await > 40ms during the spike (planted)", any(p.get("await", 0) > 40 for p in disk12))

    conn = d.get("network_connections") or {}
    cs = conn.get("summary") or {}
    states = {x["state"]: x["count"] for x in cs.get("states", [])}
    warns = [f["title"] for f in conn.get("findings", []) if f["severity"] == "warn"]
    check(f"Network > Connections: {cs.get('inet')} internet sockets from ss -peaonmi, 60 CLOSE_WAIT and 55 SYN_RECV, 120 connections from 203.0.113.200 (planted)",
          cs.get("tool") == "ss" and states.get("CLOSE_WAIT") == 60 and states.get("SYN_RECV") == 55 and (cs.get("remotes") or [{}])[0] == {"name": "203.0.113.200", "count": 120}, str(states))
    check("Network > Connections: the warnings - exposed insecure services, CLOSE_WAIT, SYN_RECV, a port malware is known for, one remote address (planted)",
          len(warns) == 5 and "60 sockets in CLOSE_WAIT" in warns and "55 sockets in SYN_RECV" in warns and any("malware" in t for t in warns), str(warns))
    sec = d.get("security") or {}
    counts = sec.get("checks") or {}
    check(f"Security: {counts.get('violation')} of {counts.get('total')} checks violated, none unjudged (planted; P4 and F1 are not planted)",
          counts.get("total") == 79 and counts.get("violation") == 77 and counts.get("pass") == 2 and counts.get("missing") == 0, str(counts))
    import json as _json
    import mock_sos_security
    objs = (d.get("sec_checks") or {}).get("", {})
    check("Security Checks: 79 checks, each with the source Jacarium and a reference; L2 (login after repeated failures) names svcuser from 203.0.113.99; S13 (no post-quantum key exchange, Low) cites NIST IR 8547 4.1.2; "
          "S14 (SHA-1 and DSA signatures, Medium) CIS 1.6.3 and NIST SP 800-131A Rev. 2; S8 (the weakened crypto policy) finds LEGACY and two subpolicies",
          len(objs) == 79 and all(o["_row"]["source"] == "Jacarium" and o["_row"]["reference"] for o in objs.values())
          and "svcuser from 203.0.113.99" in _json.dumps(objs.get("L2", {}).get("_detail", {}).get("tables", []))
          and objs.get("S13", {}).get("_row", {}).get("reference") == "NIST IR 8547 4.1.2" and objs.get("S13", {}).get("_state", {}).get("text") == "Violation" and objs.get("S13", {}).get("_row", {}).get("severity") == "Low"
          and objs.get("S14", {}).get("_row", {}).get("reference") == "CIS 1.6.3 \u00b7 NIST SP 800-131A Rev. 2 3, 9" and objs.get("S14", {}).get("_row", {}).get("severity") == "Medium" and objs.get("S14", {}).get("_row", {}).get("found") == 6
          and objs.get("S8", {}).get("_row", {}).get("found") == 3 and objs.get("S8", {}).get("_row", {}).get("check") == "System crypto policy is weakened", str(list(objs)[:5]))
    found = lambda cid: [(r[1]["link"]["text"] if isinstance(r[1], dict) else r[1], r[2]) for t in objs.get(cid, {}).get("_detail", {}).get("tables", []) for r in t["rows"]]   # noqa: E731
    p14, p15 = found("P14"), found("P15")
    check("Security > Processes & Persistence: P14 (Medium) lists the four outgoing connections to a mining pool's port - not the private peer on 4444, the listener on 5555, the web client from port 3333; "
          "P15 (Low) the two programs no package owns at 80 % of a CPU or more - not the packaged worker, the four-second compiler, the bare name (planted)",
          [n for n, _w in p14] == ["kdevtmpfsi", "example-cruncher", "example-cruncher", "example-worker"] and objs["P14"]["spec"]["severity"] == "Medium" and any("203.0.113.140:14444" in w for _n, w in p14)
          and not any(x in w for _n, w in p14 for x in (mock_sos_security.PRIVATE_PEER, "203.0.113.76", ":9999"))
          and [n for n, _w in p15] == ["/srv/example/bin/example-cruncher", "/opt/example/bin/example-solver"] and objs["P15"]["spec"]["severity"] == "Low"
          and objs["P14"]["_row"]["reference"] == objs["P15"]["_row"]["reference"] == "T1496.001", str((p14, p15)))
    jobs = (d.get("sec_jobs") or {}).get("", {})
    kinds_seen = {}
    for o in jobs.values():
        kinds_seen[o["spec"]["kind"]] = kinds_seen.get(o["spec"]["kind"], 0) + 1
    check(f"Security > Scheduled Jobs: {len(jobs)} rows - 14 cron (one only the cron log knows), 3 anacron, 2 at, 10 systemd timers, and who may use cron and at; the timer that pipes a download to a shell is J1 (planted)",
          kinds_seen == {"Cron": 14, "Anacron": 3, "At": 2, "Systemd timer": 10, "Access control": 2} and jobs.get("cache-refresh.timer", {}).get("_row", {}).get("checks") == "J1, J8"
          and jobs.get("example-backup.timer", {}).get("_row", {}).get("next") == "Tue 2026-10-13 02:00:00 UTC" and jobs.get("at job 7", {}).get("_row", {}).get("user") == "apache", str(kinds_seen))
    check("Security Checks: J1-J10 (Scheduled Jobs) are all violated by what is planted", all(objs.get(f"J{n}", {}).get("_state", {}).get("text") == "Violation" for n in range(1, 11)),
          str({f"J{n}": objs.get(f"J{n}", {}).get("_state", {}).get("text") for n in range(1, 11)}))
    check("Security: the planted password-looking value is in no security page's data",
          mock_sos_security.PLANTED_SECRET not in _json.dumps([d.get(k) for k in ("security", "sec_checks", "sec_logins", "sec_ssh", "sec_persistence", "sec_jobs", "sec_selinux", "sec_firewall", "sec_tls", "sec_web", "network_connections")]))
    # Web Server TLS (T1-T3): a block of its own
    tls = (d.get("sec_tls") or {}).get("", {})
    check("Security > Web Server TLS: T1 names the httpd virtual host with SSLProtocol all -SSLv3 and the nginx server with ssl_protocols TLSv1 TLSv1.1 TLSv1.2, T2 its RC4 and 3DES suites, T3 compression and insecure "
          "renegotiation; the stock ssl.conf (PROFILE=SYSTEM, no SSLProtocol) is in none of them (planted)",
          sorted(tls) == ["T1", "T2", "T3"] and all(o["_state"]["text"] == "Violation" for o in tls.values())
          and [n for n, _w in found("T1")] == [f"{mock_sos_security.TLS_HTTPD_VHOST} (*:443)", f"{mock_sos_security.TLS_NGINX_SERVER} (8443)"]
          and [w.split(": ")[1] for _n, w in found("T2")] == ["RC4", "3DES"] and len(found("T3")) == 2
          and "_default_" not in _json.dumps([o["_detail"]["tables"] for o in tls.values()]) and tls["T1"]["_row"]["reference"] == "SP 800-52r2 3.1 \u00b7 RFC 8996" and "(S8)" in tls["T1"]["status"]["note"],
          str({c: found(c) for c in ("T1", "T2", "T3")}))
    # Security > Tracked Issues: the selected public issues, each with a verdict
    tracked = (d.get("sec_tracked") or {}).get("", {})
    check("Security > Tracked Issues: the glibc issue is Affected (2.34-100.el9_4.2 against the fixed 2.34-290.el9_9.2, planted), the OpenSSL erratum Not affected (openssl-libs is not installed); each names its public source; "
          "the group page counts 1 of 2 and lists the affected one",
          {k: o["_state"]["text"] for k, o in tracked.items()} == {"CVE-2026-136270": "Affected", "RHSA-2026:111466": "Not affected"} and tracked["CVE-2026-136270"]["_state"]["kind"] == "bad"
          and "2.34-100.el9_4.2" in tracked["CVE-2026-136270"]["status"]["why"] and all(o["spec"]["sources"] and all(u.startswith("https://access.redhat.com/") for u in o["spec"]["sources"]) for o in tracked.values())
          and (d["security"].get("tracked") or {}).get("affected") == 1 and (d["security"].get("tracked") or {}).get("total") == 2
          and any(f["title"] == "Tracked Issues: CVE-2026-136270: affected" and f["severity"] == "bad" for f in d["security"]["findings"]), str({k: o["_state"] for k, o in tracked.items()}))
    # after a break-in through a web application (P16, P17, A9, A10, W1, W2): a block of its own
    webd = (d.get("sec_web") or {}).get("", {})
    check("Security > Web Access Logs: W1 names the address with ARTEX's user agents, sqlmap's and the Nmap scripts of a private address; W2 the address with two minutes of path guessing - no URL in either; "
          "P16 lists the shells and tools under httpd, php-fpm, postgres and java, P17 curl, ngrok and ssh, A9 /usr/bin/cat, A10 the five account files (planted)",
          sorted(webd) == ["W1", "W2"] and all(o["_state"]["text"] == "Violation" for o in webd.values())
          and [n for n, _w in found("W1")] == [mock_sos_security.AGENT_CLIENT, mock_sos_security.SQLMAP_CLIENT, mock_sos_security.OWN_SCANNER] and [n for n, _w in found("W2")] == [mock_sos_security.AGENT_CLIENT]
          and "guess-" not in _json.dumps(webd) and "item.php" not in _json.dumps(webd)
          and [n for n, _w in found("P16")] == ["bash", "sh", "curl", "ncat", "bash", "sh"] and [n for n, _w in found("P17")] == ["curl", "ngrok", "ssh"]
          and [n for n, _w in found("A9")] == ["/usr/bin/cat"] and len(found("A10")) == 5 and "nuclei" in [n for n, _w in found("P2")],
          str({c: found(c) for c in ("W1", "W2", "P16", "P17", "A9", "A10")}))
    # what the audit log recorded and brute force beyond one address (A11-A15, L11-L14, L6's audit records): a block of its own
    check("Security > SELinux & Audit: A11 names sh, bash, agent.py and the sudo command by their programs, A12 the module loaded with insmod and the one loaded by hand, A13 /usr/bin/date, "
          "A14 the four rule keys, A15 the daemon's end by a signal, its abort and the lost records - no command line in any (planted)",
          [n for n, _w in found("A11")] == ["sh", "bash", "agent.py", "sh"] and [n for n, _w in found("A12")] == [mock_sos_security.ROOTKIT_MODULE, "br_netfilter"] and [n for n, _w in found("A13")] == ["/usr/bin/date"]
          and [n for n, _w in found("A14")] == ["example-secrets", "exec", "kernel_modules", "time-change"] and [n for n, _w in found("A15")] == ["DAEMON_END", "DAEMON_ABORT", "lost 418"]
          and objs["A11"]["_row"]["reference"] == "CIS 6.3.3.2 \u00b7 T1059.004, T1548.003" and objs["A14"]["_row"]["severity"] == "Info" and "x.sh" not in _json.dumps([objs[c] for c in ("A11", "A12", "A13", "A14", "A15")]),
          str({c: found(c) for c in ("A11", "A12", "A13", "A14", "A15")}))
    check("Security > Logins & Accounts: L11 names the account guessed from nine addresses, L12 the address that tried fourteen names, L13 the locked account, L14 Postfix, Dovecot, cockpit, vsftpd and the web login form "
          "by service and address; L6 lists the removed account from the audit log beside the secure log's - the person who mistypes is in none (planted)",
          [n for n, _w in found("L11")] == [mock_sos_security.DIST_ACCOUNT] and [n for n, _w in found("L12")] == [mock_sos_security.SPRAYER] and [n for n, _w in found("L13")] == [mock_sos_security.DIST_ACCOUNT]
          and [n for n, _w in found("L14")] == [mock_sos_security.SMTP_CLIENT, mock_sos_security.IMAP_CLIENT, mock_sos_security.COCKPIT_CLIENT, mock_sos_security.FTP_CLIENT, mock_sos_security.LOGIN_FORM_CLIENT]
          and [n for n, _w in found("L6")] == ["toor", "backup", "backup", "backup", "olduser", "olduser"] and objs["L12"]["_row"]["reference"] == "CIS 5.3.3.1.1 \u00b7 T1110.003"
          and mock_sos_security.MISTYPER not in _json.dumps([objs[c] for c in ("L11", "L12", "L13", "L14")]) and "jenkins" not in _json.dumps(objs["L12"]),
          str({c: found(c) for c in ("L6", "L11", "L12", "L13", "L14")}))

    st = (d["kernel_stack_traces"] or {}).get("stack_traces", {})
    traces = st.get("traces", [])
    check("Kernel Stack Traces: 6 traces (2 WARNING, 1 BUG, 2 soft lockups, 1 RCU stall, planted), the WARNING from example_fastpath.c:412 on a tainted kernel",
          len(traces) == 6 and [t for t in traces if t["file"] == "drivers/example/example_fastpath.c:412" and t["comm"] == "example-worker" and len(t["call_trace"]) >= 5]
          and sorted(t["type"] for t in traces) == ["bug", "rcu_stall", "soft_lockup", "soft_lockup", "warning", "warning"], str([(t["type"], t["file"]) for t in traces])[:300])
    check("Kernel Stack Traces: the two identical WARNINGs are one group of 2, four groups in all, every event seen in the journal AND dmesg (deduped)",
          st.get("summary", {}).get("groups") == 4 and st["groups"][0]["count"] == 2 and st["groups"][0]["type_key"] == "warning"
          and all("dmesg" in t["sources"] and "journal" in t["sources"] for t in traces), str([(g["type_key"], g["count"]) for g in st.get("groups", [])]))
    hung = (d["kernel_hung_task"] or {}).get("hung_tasks", [])
    h4311 = [h for h in hung if h["details"]["pid"] == "4311"]
    check("Kernel Hung Tasks: example-worker:4311 blocked (122s and 245s, planted), pid/ppid from both the padded and the tight kernel line",
          len(h4311) == 2 and all(h["details"]["ppid"] == "4200" and h["details"]["state"] == "D" for h in h4311)
          and len(h4311[0]["details"]["call_trace"]) >= 10, str([(h.get("task_line"), h["details"].get("ppid")) for h in hung]))
    hg = (d["kernel_hung_task"] or {}).get("hung_groups", [])
    check("Kernel Hung Tasks: 4 reports of 3 tasks in 3 blocking functions (nfs, the RHEL 7 style xfs one blocked in xlog_wait, the RHEL 8 style jbd2 one)",
          len(hung) == 4 and sorted(g["function"] for g in hg) == ["jbd2_log_wait_commit", "nfs_wait_on_request", "xlog_wait"]
          and [t["ppid"] for g in hg if g["function"] == "xlog_wait" for t in g["tasks"]] == ["2"], str([(g["function"], g["module"], g["count"]) for g in hg]))
    oom = (d["kernel_oom_killer"] or {}).get("oom_killer", [])
    check("Kernel OOM Killer: 4 OOM kills (3 global of example-worker incl. the one only in messages-20261005.gz, 1 cgroup-limit of payments-api)",
          len(oom) == 4 and all("Killed process" in b for b in oom) and sum("example-worker" in b for b in oom) == 3 and sum("payments-api" in b for b in oom) == 1, str(len(oom)))
    oe = (d["kernel_oom_killer"] or {}).get("oom_events", [])
    check("Kernel OOM Killer: the cgroup kill carries CONSTRAINT_MEMCG with usage = limit 8.0 GB, the global ones CONSTRAINT_NONE",
          sorted(e["constraint"]["name"] for e in oe) == ["CONSTRAINT_MEMCG", "CONSTRAINT_NONE", "CONSTRAINT_NONE", "CONSTRAINT_NONE"]
          and [e["constraint"]["memcg_limit"] for e in oe if e["constraint"]["name"] == "CONSTRAINT_MEMCG"] == ["8.0 GB"], str([(e["victim"]["comm"], e["constraint"]["name"]) for e in oe]))

    lvd = d["log_viewer"] or {}
    logs = {l["name"]: l for l in lvd.get("available_logs", [])}
    check(f"Log Viewer: {len(logs)} log files listed, system journal first", "journalctl (system)" in logs and logs["journalctl (system)"]["type"] == "system")
    for expect in ("journalctl (boot)", "audit/audit.log", "dnf.log", "rhsm/rhsm.log", "example-app/app.log"):
        check(f"Log Viewer: lists {expect}", expect in logs, str(sorted(logs)))
    dr = lvd.get("date_range", {})
    check("Log Viewer: journal date range 2026-10-09 .. 2026-10-12", (dr.get("start") or "").startswith("2026-10-09") and (dr.get("end") or "").startswith("2026-10-12"), str(dr))
    check("Log Viewer: no unavailable logs", lvd.get("unavailable_logs") == [])

    # Stream the journal the way the tab does (full range), count severities and detected issues
    r = client.post("/parse_log_viewer_stream", json={"directory": directory, "start_date": dr.get("start"), "end_date": dr.get("end"),
                                                      "log_paths": [logs["journalctl (system)"]["path"]]})
    check("Log Viewer: /parse_log_viewer_stream answers 200", r.status_code == 200, r.get_data(as_text=True)[:200])
    entries, sev, issues, done = [], {}, {}, False
    for chunk in r.get_data(as_text=True).split("\n\n"):
        if not chunk.startswith("data: "):
            continue
        obj = json.loads(chunk[6:])
        if obj.get("done"):
            done = True
        for e in obj.get("entries", []):
            entries.append(e)
            sev[e["severity"]] = sev.get(e["severity"], 0) + 1
            for i in e.get("issues", []):
                issues[i] = issues.get(i, 0) + 1
    check(f"Log Viewer stream: {len(entries)} entries, done event received", done and len(entries) >= 2500, str(len(entries)))
    check(f"Log Viewer stream: every severity present {sev}", all(sev.get(s) for s in ("critical", "error", "warning", "info", "debug")))
    check(f"Log Viewer stream: issue detectors fire {issues}",
          all(issues.get(i) for i in ("oom_killer", "segfault", "disk_error", "network_error", "service_failed", "authentication_failure")))
    check("Log Viewer stream: entries sorted by time", all(a["timestamp_obj"] <= b["timestamp_obj"] for a, b in zip(entries, entries[1:]) if a["timestamp_obj"] and b["timestamp_obj"]))
    procs_seen = {e["process"] for e in entries}
    check("Log Viewer stream: processes sshd, kernel, example-worker, chronyd, setroubleshoot, httpd present", {"sshd", "kernel", "example-worker", "chronyd", "setroubleshoot", "httpd"} <= procs_seen, str(sorted(procs_seen)))
    # A narrow window: only day 11 09:00-10:00 should contain the kernel WARNING trace
    r = client.post("/parse_log_viewer_stream", json={"directory": directory, "start_date": "2026-10-11T09:00:00", "end_date": "2026-10-11T10:00:00",
                                                      "log_paths": [logs["journalctl (system)"]["path"]]})
    window = [e for chunk in r.get_data(as_text=True).split("\n\n") if chunk.startswith("data: ") for e in json.loads(chunk[6:]).get("entries", [])]
    check(f"Log Viewer stream: 1-hour window returns a slice ({len(window)} entries) incl. the WARNING trace",
          0 < len(window) < len(entries) and any("cut here" in e["message"] for e in window) and all(e["timestamp"].startswith("Oct 11 09") for e in window))
    # Other log formats stream too
    for name in ("audit/audit.log", "dnf.log", "rhsm/rhsm.log", "example-app/app.log"):
        r = client.post("/get_log_date_range", json={"directory": directory, "log_paths": [logs[name]["path"]]})
        rng = (r.get_json() or {}).get("date_range", {})
        r2 = client.post("/parse_log_viewer_stream", json={"directory": directory, "start_date": rng.get("start"), "end_date": rng.get("end"), "log_paths": [logs[name]["path"]]})
        n = sum(len(json.loads(c[6:]).get("entries", [])) for c in r2.get_data(as_text=True).split("\n\n") if c.startswith("data: "))
        check(f"Log Viewer: {name} has a date range and streams {n} entries", r.status_code == 200 and n > 10, str(rng))


def verify_mustgather(client, directory):
    print(f"\n== must-gather: {directory}")
    # Every YAML the generator wrote must load with PyYAML (the parsers' loader)
    bad = []
    n = 0
    for root, _, files in os.walk(directory):
        for f in files:
            if f.endswith(".yaml"):
                n += 1
                try:
                    with open(os.path.join(root, f)) as fh:
                        obj = yaml.safe_load(fh)
                    if not isinstance(obj, dict) or "kind" not in obj:
                        bad.append(f)
                except Exception as exc:
                    bad.append(f"{f}: {exc}")
    check(f"must-gather: all {n} YAML files load with yaml.safe_load and carry a kind", not bad, str(bad[:5]))

    res = walk_tabs(client, "mustgather", directory)
    check_tabs("mustgather", res)
    d = {k: v["data"] for k, v in res.items()}

    au = (d.get("audit") or {}).get("audit") or {}
    at = au.get("totals") or {}
    check("Audit: 3,058 requests over 17 files (one is the tracked issue's planted sign, mock_tracked.py), 12 malformed lines, 413 forbidden (the scanner's spike and the old registry-secret denial), 20 throttled, 4 impersonations, one spike on the timeline",
          at.get("events") == 3058 and at.get("files") == 17 and at.get("malformed") == 12 and at.get("forbidden") == 413 and at.get("throttled") == 20 and at.get("impersonation") == 4
          and len((au.get("timeline") or {}).get("spikes", [])) == 1, str(at))
    srows = {r["id"]: (r["count"], r["result"], r["users"][0]["name"] if r["users"] else "") for r in au.get("security_rows") or []}
    check("Audit: the security checks counted by the scan - 2 execs, an attach, a port-forward, a read of the kubeadmin Secret, 2 requests by kube:admin, an anonymous list, a binding to cluster-admin, the scanner's 403s; nothing impersonated read a Secret, nobody touched ACS's admin Secret",
          srows == {"L1": (2, "Violation", "alice"), "L2": (1, "Violation", "bob-admin"), "L3": (1, "Violation", "alice"), "L4": (1, "Violation", "bob-admin"), "L5": (0, "Pass", ""), "L6": (0, "Pass", ""),
                    "I1": (1, "Violation", "system:anonymous"), "I2": (2, "Violation", "kube:admin"), "I3": (1, "Violation", "bob-admin"), "I4": (1, "Violation", "system:serviceaccount:demo-app:example-scanner")}, str(srows))
    from parsers.mustgather import audit_search
    sq, _ = audit_search.validate({"preset": "changes", "aggregates": True, "limit": 1000})
    sr = audit_search.search(directory, sq)
    hl = {}
    for e in sr["events"]:
        for h in (e.get("change") or {}).get("highlights", []):
            hl.setdefault(h["type"], []).append(h["text"])
    check("Audit: the profile note reads Default from the APIServer config with the oauth custom rule; an Events search with the Changes preset finds master-2's bodies: the image bump, scale, RBAC grant/revoke, Secret key names and deleteOptions",
          (au.get("profile") or {}).get("profile") == "Default" and (au.get("profile") or {}).get("config_profile") == "Default" and len((au.get("profile") or {}).get("custom_rules") or []) == 1
          and sr["ok"] and sr["total"] > 100 and any("1.4.0 \u2192" in t for t in hl.get("image", [])) and "replicas 3 \u2192 5" in hl.get("scale", []) and any(t.startswith("binding removed") for t in hl.get("rbac", []))
          and "key token added (value never shown)" in hl.get("secret", []) and any("gracePeriodSeconds=30" in t for t in hl.get("delete", [])),
          str({"profile": (au.get("profile") or {}).get("profile"), "config": (au.get("profile") or {}).get("config_profile"), "rules": len((au.get("profile") or {}).get("custom_rules") or []), "ok": sr.get("ok"), "total": sr.get("total"), "error": sr.get("error"), "types": {k: len(v) for k, v in hl.items()}}))
    sd = audit_search.search(directory, audit_search.validate({"preset": "sensitive_deletes", "aggregates": True})[0])
    sr_reads = audit_search.search(directory, audit_search.validate({"preset": "secret_reads"})[0])
    rb = audit_search.search(directory, audit_search.validate({"preset": "rbac_changes"})[0])
    check("Audit > Events presets: the planted namespace delete by bob-admin among the sensitive deletes, alice's three secret reads, the RBAC changes",
          any(e["user"] == "bob-admin" and e["resource"] == "namespaces" and e["verb"] == "delete" for e in sd["events"]) and sr_reads["total"] >= 3 and rb["total"] >= 4, str({"sensitive": sd["total"], "secret_reads": sr_reads["total"], "rbac": rb["total"]}))

    lc = (d.get("log_collection") or {}).get("log_collection") or {}
    sections = {s["key"]: s for s in lc.get("sections", [])}
    # the order the page offers is the registry's (backend/log_viewer.py PARSERS): every group, then its sub-tabs.
    # Log Collection closes it, with its own sub-tabs (the Log Viewer, ...) after it - read from the registry, so a
    # sub-tab added there needs no change here
    registry = lv.PARSERS["mustgather"]
    order = [key for tab, info in registry.items() for key in [tab] + list(info.get("sub_tabs") or {})]
    tail = ["log_collection"] + list(registry["log_collection"].get("sub_tabs") or {})
    check("Tabs: offered in the registry's order, every group followed by its sub-tabs", list(res) == order, str(list(res)))
    check(f"Log Collection: the last group, followed only by its sub-tabs ({', '.join(tail[1:]) or 'none'})", list(registry)[-1] == "log_collection" and list(res)[-len(tail):] == tail, str(list(res)[-len(tail) - 1:]))
    check("Log Collection: sections for the top-level dirs, namespaces, container logs, host service, audit and network logs",
          list(sections) == ["top", "namespaces", "pod_logs", "host", "audit", "network"], str(list(sections)))
    check("Log Collection: every section largest first, the workers' kubelet log the largest host service log, master-0 the largest audit log",
          all([i["size"] for i in s["rows"]] == sorted([i["size"] for i in s["rows"]], reverse=True) for s in sections.values())
          and sections["host"]["rows"][0]["name"] == "workers/kubelet_service.log" and sections["audit"]["rows"][0]["name"].startswith("kube-apiserver/"),
          str([(k, s["rows"][0]["name"]) for k, s in sections.items()]))
    check("Log Collection: the top-level totals add up to the whole must-gather", sum(i["size"] for i in sections["top"]["rows"]) == lc.get("total_size") and lc.get("total_files", 0) > 100, str(lc.get("total_size")))

    sysd = d["system"] or {}
    check("Cluster: version 4.16.12 on channel stable-4.16", sysd.get("cluster_version", {}).get("version") == "4.16.12" and sysd.get("cluster_version", {}).get("channel") == "stable-4.16", str(sysd.get("cluster_version")))
    check("Cluster: kubelet v1.29.8, OVNKubernetes, BareMetal, UPI", (sysd.get("kubernetes_version"), sysd.get("network_type"), sysd.get("platform"), sysd.get("install_method")) == ("v1.29.8+f10c92d", "OVNKubernetes", "BareMetal", "UPI"), str(sysd)[:300])
    check("Cluster: collection timestamps read from the top-level timestamp file", (sysd.get("collection_timestamps", {}).get("first") or "").startswith("2026-10-12 14:40:12"))
    check("Cluster: proxy configured (proxy.example.test:3128)", sysd.get("proxy_config", {}).get("configured") is True)
    ops = {o["metadata"]["name"]: o for o in sysd.get("cluster_operators", [])}

    def cstat(op, ctype):
        return next((c["status"] for c in ops.get(op, {}).get("status", {}).get("conditions", []) if c["type"] == ctype), None)
    check(f"Cluster: {len(ops)} cluster operators; monitoring Degraded=True (planted)", len(ops) == 19 and cstat("monitoring", "Degraded") == "True")
    check("Cluster: machine-config Progressing=True, others Available and not degraded",
          cstat("machine-config", "Progressing") == "True" and all(cstat(o, "Available") == "True" for o in ops) and sum(1 for o in ops if cstat(o, "Degraded") == "True") == 1)

    ev = d["events"] or {}
    total = sum(len(v) for v in ev.values())
    warnings = [e for v in ev.values() for e in v if e.get("type") == "Warning"]
    check(f"Events: {total} events across {len(ev)} namespaces, {len(warnings)} Warning", total >= 20 and len(warnings) >= 8, str({k: len(v) for k, v in ev.items()}))
    reasons = {e["reason"] for e in warnings}
    check("Events: BackOff, Unhealthy, NodeNotReady, SystemOOM, FailedUpdate, SlowRequest warnings (planted)", {"BackOff", "Unhealthy", "NodeNotReady", "SystemOOM", "FailedUpdate", "SlowRequest"} <= reasons, str(sorted(reasons)))

    al = d["alerts"] or {}
    firing = {a["name"] for a in al.get("firing", [])}
    check(f"Firing Alerts: {len(al.get('firing', []))} firing of {len(al.get('all', []))} rules", len(al.get("firing", [])) == 11 and len(al.get("all", [])) == 14, str(sorted(firing)))
    check("Firing Alerts: KubePodCrashLooping, KubeNodeNotReady, KubeletDown (critical), ClusterOperatorDegraded, etcdHighFsyncDurations, TargetDown",
          {"KubePodCrashLooping", "KubeNodeNotReady", "KubeletDown", "ClusterOperatorDegraded", "etcdHighFsyncDurations", "TargetDown"} <= firing)
    check("Firing Alerts: ages computed relative to the collection time (KubePodCrashLooping ~22s old eval)",
          all(0 <= a["age_seconds"] < 120 for a in al.get("firing", [])), str([a["age_seconds"] for a in al.get("firing", [])][:5]))

    nodes = d["nodes"] or {}

    def ready(n):
        return next((c["status"] for c in nodes.get(n, {}).get("status", {}).get("conditions", []) if c["type"] == "Ready"), None)
    check("Nodes: 5 nodes (3 control-plane, 2 workers)", len(nodes) == 5 and sum(1 for n in nodes.values() if "node-role.kubernetes.io/worker" in n["metadata"]["labels"]) == 2, str(sorted(nodes)))
    nm = d.get("nmstate") or {}
    nm_titles = [(f["severity"], f["title"]) for f in nm.get("findings") or []]
    check("Node Network Config (NNCP): worker-br-ex Degraded, worker-1's enactment Failing, worker-1 mismatching both policies (planted), worker-0 as desired",
          ("bad", "Policy worker-br-ex is Degraded") in nm_titles and ("bad", "worker-1: enactment of worker-br-ex is Failing") in nm_titles
          and [n["node"] for n in nm.get("nodes") or [] if n["mismatches"]] == ["worker-1"]
          and [m["lines"] for m in next(n for n in nm["nodes"] if n["node"] == "worker-1")["mismatches"] if m["policy"] == "worker-br-vm"] == [["br-vm: bridge ports missing eth3", "br-vm: bridge ports extra eth4"]]
          and all(len(n["ovn_ports"]) == 7 for n in nm["nodes"]), str(nm_titles))
    check("Nodes: worker-1 Ready=Unknown with unreachable taints (planted), others Ready=True",
          ready("worker-1") == "Unknown" and all(ready(n) == "True" for n in nodes if n != "worker-1") and nodes["worker-1"]["spec"].get("taints"))
    check("Nodes: InternalIP 10.0.0.x, kubelet v1.29.8, RHCOS osImage",
          all(any(a["type"] == "InternalIP" and a["address"].startswith("10.0.0.") for a in n["status"]["addresses"]) and n["status"]["nodeInfo"]["osImage"].startswith("Red Hat Enterprise Linux CoreOS") for n in nodes.values()))

    mcp = {m["name"]: m for m in (d["mcp"] or [])}
    check("Machine Config Pools: master Updated, worker Degraded with 1 degraded / 1 unavailable (planted)",
          mcp.get("master", {}).get("updated") == "True" and mcp.get("worker", {}).get("degraded") == "True" and mcp.get("worker", {}).get("degraded_machine_count") == 1 and mcp.get("worker", {}).get("unavailable_machine_count") == 1, str({k: (v.get("updated"), v.get("degraded")) for k, v in mcp.items()}))

    pods = d["pod"] or {}
    pods = {ns: v for ns, v in pods.items() if not ns.startswith("_")}   # "_nodes": the pods-per-node chart's data, not a namespace
    allpods = {name: p for ns in pods.values() for name, p in ns.items()}
    check(f"Pods: {len(allpods)} pods in {len(pods)} namespaces, ages computed", len(allpods) >= 18 and all("_age_seconds" in p for p in allpods.values()), str({k: len(v) for k, v in pods.items()}))
    crash = allpods.get("payments-worker-7b8c9d0e1-efghi", {})
    cs = crash.get("status", {}).get("containerStatuses", [{}])[0]
    check("Pods: payments-worker CrashLoopBackOff, 42 restarts, previous.log with traceback (planted)",
          cs.get("state", {}).get("waiting", {}).get("reason") == "CrashLoopBackOff" and cs.get("restartCount") == 42
          and os.path.getsize(os.path.join(directory, mock_image_dir(directory), "namespaces/payments-demo/pods/payments-worker-7b8c9d0e1-efghi/worker/worker/logs/previous.log")) > 500)
    oomp = allpods.get("payments-api-5f6d7c8b9-zabcd", {})
    cs = oomp.get("status", {}).get("containerStatuses", [{}])[0]
    check("Pods: payments-api-...-zabcd lastState OOMKilled (exit 137), 7 restarts (planted)",
          cs.get("lastState", {}).get("terminated", {}).get("reason") == "OOMKilled" and cs.get("lastState", {}).get("terminated", {}).get("exitCode") == 137 and cs.get("restartCount") == 7)
    notready = allpods.get("demo-web-7d9f8b6c5-klmno", {})
    check("Pods: demo-web-...-klmno on worker-1 is Running but Not Ready (planted)",
          notready.get("spec", {}).get("nodeName") == "worker-1" and notready.get("status", {}).get("phase") == "Running" and not notready["status"]["containerStatuses"][0]["ready"])
    for ns, pod_name, cont in (("demo-app", "demo-web-7d9f8b6c5-abcde", "web"), ("openshift-etcd", "etcd-master-0", "etcd")):
        p = os.path.join(directory, mock_image_dir(directory), f"namespaces/{ns}/pods/{pod_name}/{cont}/{cont}/logs/current.log")
        check(f"Pods: {ns}/{pod_name} has {cont} current.log in the must-gather layout", os.path.isfile(p) and os.path.getsize(p) > 100)

    dep = d["deployment"] or {}
    pw = dep.get("payments-demo", {}).get("payments-worker", {})
    check("Deployments: payments-worker 0/1 available, Progressing=False ProgressDeadlineExceeded (planted)",
          pw.get("status", {}).get("availableReplicas", 0) == 0 and any(c["type"] == "Progressing" and c["reason"] == "ProgressDeadlineExceeded" for c in pw.get("status", {}).get("conditions", [])), str(pw.get("status"))[:200])
    check("Deployments: demo-web 2/3 available (one replica on the NotReady node)", dep.get("demo-app", {}).get("demo-web", {}).get("status", {}).get("availableReplicas") == 2)
    rs = d["replicaset"] or {}
    check("Replica Sets: 4 replicasets across demo-app and payments-demo", sum(len(v) for v in rs.values()) == 4, str({k: list(v) for k, v in rs.items()}))
    ds = d["daemonset"] or {}
    ne = ds.get("openshift-monitoring", {}).get("node-exporter", {}).get("status", {})
    check("Daemon Sets: node-exporter desired 5, ready 4, unavailable 1 (planted)", (ne.get("desiredNumberScheduled"), ne.get("numberReady"), ne.get("numberUnavailable")) == (5, 4, 1), str(ne))
    ss = d["statefulset"] or {}
    pk = ss.get("openshift-monitoring", {}).get("prometheus-k8s", {}).get("status", {})
    check("Stateful Sets: prometheus-k8s 1/2 ready (planted), postgres-demo 1/1", pk.get("readyReplicas") == 1 and pk.get("replicas") == 2 and ss.get("payments-demo", {}).get("postgres-demo", {}).get("status", {}).get("readyReplicas") == 1)
    pdbs = d["pdb"] or {}
    pa = pdbs.get("payments-demo", {}).get("payments-api-pdb", {}).get("status", {})
    check("Pod Disruption Budgets: payments-api-pdb disruptionsAllowed 0 (planted), demo-web-pdb allows 1",
          pa.get("disruptionsAllowed") == 0 and pdbs.get("demo-app", {}).get("demo-web-pdb", {}).get("status", {}).get("disruptionsAllowed") == 1)
    cms = {f"{c['namespace']}/{c['name']}": c for c in (d["configmap"] or {}).get("configmaps", [])}
    pcm = cms.get("payments-demo/payments-config", {})
    check("Config Maps: 4 in 3 namespaces; payments-config has 6 keys (1 binary), 2 credential-like (planted, masked on the page); the rows carry no value",
          len(cms) == 4 and pcm.get("keys") == 6 and pcm.get("binary_keys") == 1 and pcm.get("masked") == 2 and "PLACEHOLDER" not in json.dumps(d["configmap"]), str(sorted(cms)))
    secs = {f"{c['namespace']}/{c['name']}": c for c in (d["secret"] or {}).get("secrets", [])}
    psec = secs.get("payments-demo/payments-api-secrets", {})
    check("Secrets: 12 in 2 namespaces; payments-api-secrets has 4 keys, 3 with values (planted placeholders, every one masked on the page) and 1 not collected; the token secret names its service account; no value in the rows",
          len(secs) == 12 and psec.get("keys") == 4 and psec.get("collected") == 3 and psec.get("not_collected") == 1 and secs.get("payments-demo/payments-builder-token-x7k2p", {}).get("service_account") == "payments-builder"
          and "PLACEHOLDER" not in json.dumps(d["secret"]) and "UExBQ0VIT0xERVI" not in json.dumps(d["secret"]), str(sorted(secs)))
    csvs = d["clusterserviceversion"] or {}
    check("ClusterServiceVersions: 5 in 3 namespaces (a list file and per-object files); example-audit-operator.v2.0.0 Failed (planted); the ledger operator's copy in demo-app is named as one; "
          "the External Secrets Operator of the tracked issue Succeeded",
          sum(len(v) for v in csvs.values()) == 5 and sorted(csvs) == ["demo-app", "external-secrets-operator", "payments-demo"] and csvs["external-secrets-operator"]["external-secrets-operator.v1.0.0"]["_state"]["kind"] == "ok" and csvs["demo-app"]["example-audit-operator.v2.0.0"]["_state"]["kind"] == "bad"
          and csvs["demo-app"]["example-ledger-operator.v1.4.2"]["_copy_of"] == "payments-demo" and csvs["payments-demo"]["example-ledger-operator.v1.4.2"]["status"]["phase"] == "Succeeded", str({k: list(v) for k, v in csvs.items()}))
    olm_subs = d["subscription"] or {}
    check("Subscriptions: 6 in 3 namespaces; example-cache-operator UpgradePending on a Manual approval, example-mesh-operator's resolution failed, example-backup-operator's catalog and install plan are missing (planted), the other three at their latest known CSV",
          sum(len(v) for v in olm_subs.values()) == 6 and olm_subs["external-secrets-operator"]["openshift-external-secrets-operator"]["_state"]["kind"] == "ok" and olm_subs["payments-demo"]["example-backup-operator"]["_detail"]["catalog_found"] is False and olm_subs["payments-demo"]["example-backup-operator"]["_detail"]["install_plan_found"] is False and olm_subs["demo-app"]["example-cache-operator"]["_state"]["kind"] == "warn" and olm_subs["demo-app"]["example-cache-operator"]["spec"]["installPlanApproval"] == "Manual"
          and olm_subs["payments-demo"]["example-mesh-operator"]["_state"]["kind"] == "bad" and [olm_subs[ns][n]["_state"]["kind"] for ns, n in (("demo-app", "example-audit-operator"), ("payments-demo", "example-ledger-operator"))] == ["ok", "ok"],
          str({k: {n: o["_state"] for n, o in v.items()} for k, v in olm_subs.items()}))

    def states(key):
        return {(f"{ns}/{n}" if ns else n): o["_state"]["text"] for ns, v in (d[key] or {}).items() if not ns.startswith("_") for n, o in v.items() if o["_state"]["kind"] in ("bad", "warn")}
    check("Services: 7 in 2 namespaces; demo-batch selects no pod, payments-worker has no ready endpoint (planted)",
          sum(len(v) for k, v in d["service"].items() if not k.startswith("_")) == 7 and states("service") == {"demo-app/demo-batch": "No pods", "payments-demo/payments-worker": "No ready endpoints"}, str(states("service")))
    check("Routes: 4; demo-legacy's Service is missing and its certificate expired, demo-web's certificate expires in 19 days, payments-admin is not admitted (planted); no private key on the page",
          states("route") == {"demo-app/demo-legacy": "Service missing", "demo-app/demo-web": "Certificate expires soon", "payments-demo/payments-admin": "Not admitted"}
          and d["route"]["demo-app"]["demo-legacy"]["_detail"]["certificate"]["status"] == "Expired" and "not-a-key" not in json.dumps(d["route"]), str(states("route")))
    check("Ingresses: 1; a path of demo-web names a Service that is missing (planted)", states("ingress") == {"demo-app/demo-web": "Service missing"}, str(states("ingress")))
    check("PersistentVolumeClaims: 4; payments-archive Pending with a StorageClass that is missing, payments-old Lost (planted)",
          states("persistentvolumeclaim") == {"payments-demo/payments-archive": "Pending", "payments-demo/payments-old": "Lost"}
          and any(f["title"] == "StorageClass missing" for f in d["persistentvolumeclaim"]["payments-demo"]["payments-archive"]["_detail"]["findings"]), str(states("persistentvolumeclaim")))
    check("PersistentVolumes: 5 (cluster-scoped); pv-demo-0003 Released, pv-demo-0004 Failed (planted)", len(d["persistentvolume"][""]) == 5 and states("persistentvolume") == {"pv-demo-0003": "Released", "pv-demo-0004": "Failed"}, str(states("persistentvolume")))
    check("StorageClasses: 3 (cluster-scoped); two marked default (planted)", len(d["storageclass"][""]) == 3 and states("storageclass") == {"example-fast": "Default (1 of 2)", "example-standard": "Default (1 of 2)"}, str(states("storageclass")))
    check("Jobs: 5; demo-migrate-schema Failed, payments-settle-28811520 retrying, demo-report-28811880 active (planted)",
          states("job") == {"demo-app/demo-migrate-schema": "Failed", "payments-demo/payments-settle-28811520": "Retrying"} and d["job"]["demo-app"]["demo-report-28811880"]["_state"]["text"] == "Active", str(states("job")))
    check("CronJobs: 4; demo-cleanup suspended, demo-backup's hourly schedule missed for nine hours (planted); the weekday schedule is not judged",
          states("cronjob") == {"demo-app/demo-cleanup": "Suspended", "demo-app/demo-backup": "Schedule missed"}, str(states("cronjob")))
    check("InstallPlans: 3; install-x4k9q waits for a Manual approval, install-f3h8n Failed (planted); no embedded manifest on the page",
          states("installplan") == {"demo-app/install-x4k9q": "RequiresApproval", "payments-demo/install-f3h8n": "Failed"} and "made-up manifest text" not in json.dumps(d["installplan"]), str(states("installplan")))
    check("CatalogSources: 2; example-partner-catalog TRANSIENT_FAILURE (planted)", states("catalogsource") == {"payments-demo/example-partner-catalog": "TRANSIENT_FAILURE"}, str(states("catalogsource")))
    check("OperatorGroups: 3; two in demo-app (planted)", states("operatorgroup") == {"demo-app/demo-app-extra": "Multiple OperatorGroups", "demo-app/demo-app-operators": "Multiple OperatorGroups"}, str(states("operatorgroup")))
    sccs = d["securitycontextconstraints"][""]
    check("SecurityContextConstraints: 15 (cluster-scoped) - the 13 a cluster ships and 2 made-up custom ones - a plain list of their settings with no check or verdict; the pods admitted under each are counted from their annotation (37 in all)",
          len(sccs) == 15 and sorted(n for n, o in sccs.items() if o["_state"]["text"] == "Custom") == ["example-app-scc", "example-legacy-scc"] and states("securitycontextconstraints") == {}
          and all(o["_state"]["kind"] in ("muted", "info") and not o["_detail"]["findings"] for o in sccs.values()) and sum(int(o["_row"]["pods"]) for o in sccs.values()) == 37
          and {n: o["_row"]["pods"] for n, o in sccs.items() if o["_row"]["pods"] != "0"} == {"restricted-v2": "31", "hostaccess": "3", "example-app-scc": "2", "privileged": "1"},
          str({n: (o["_state"]["text"], o["_row"]["pods"]) for n, o in sccs.items()}))
    cplane = d["controlplane"][""]
    check("Control Plane: 4 components; etcd at 81% of its quota with 59 log warnings (3 of a rotated file), kube-apiserver rolling out a revision, a kube-controller-manager pod restarting (planted); kube-scheduler Healthy",
          states("controlplane") == {"etcd": "Database near quota", "kube-apiserver": "Progressing", "kube-controller-manager": "Pod restarting"} and cplane["kube-scheduler"]["_state"]["text"] == "Healthy"
          and cplane["etcd"]["_row"]["warnings"] == "59" and cplane["kube-apiserver"]["_row"]["revision"] == "11, 12" and cplane["kube-controller-manager"]["_row"]["restarts"] == "6",
          str({n: (o["_state"]["text"], o["_row"]) for n, o in cplane.items()}))

    image = os.path.join(directory, mock_image_dir(directory))
    rotated_dir = os.path.join(image, "namespaces/openshift-etcd/pods/etcd-master-1/etcd/etcd/logs/rotated")
    check("Control Plane: the layout a gather has - etcd_info holds the five files of the collection script, etcd-master-1's rotated log files are under logs/rotated/",
          sorted(os.listdir(os.path.join(image, "etcd_info"))) == ["alarm_list.json", "endpoint_health.json", "endpoint_status.json", "member_list.json", "object_count.json"]
          and sorted(os.listdir(rotated_dir)) == ["0.log.20261012-114012.gz", "0.log.20261012-124012"], str(os.listdir(os.path.join(image, "etcd_info"))))

    csrs = d["csr"] or []
    pending = [c for c in csrs if c["status"] == "Pending"]
    check(f"CSRs: {len(csrs)} requests, 2 Pending for system:node:worker-1 (planted)", len(csrs) == 6 and len(pending) == 2 and all(c["username"] == "system:node:worker-1" for c in pending), str([(c["name"], c["status"]) for c in csrs]))
    tls = d["tls_secrets"] or []
    by_status = {}
    for s in tls:
        by_status.setdefault(s["status"], []).append(s["name"])
    check(f"TLS Secrets: {len(tls)} certificates - 1 Expired (thanos-querier-tls), 3 Expiring Soon, 3 Valid (planted)",
          by_status.get("Expired") == ["thanos-querier-tls"] and len(by_status.get("Expiring Soon", [])) == 3 and len(by_status.get("Valid", [])) == 3, str(by_status))
    check("TLS Secrets: node-exporter-tls has 20 days left (relative to collection time, not today)",
          any(s["name"] == "node-exporter-tls" and 19.9 < s["days_left"] < 20.1 for s in tls), str([(s["name"], round(s["days_left"], 1)) for s in tls]))
    check("TLS Secrets: node-exporter-tls carries a 1024-bit RSA certificate (planted): weak", [s["name"] for s in tls if s.get("weak")] == ["node-exporter-tls"], str([(s["name"], s.get("weak")) for s in tls]))

    sec = {n: o["_state"]["text"] for n, o in ((d["sec_checks"] or {}).get("") or {}).items()}
    check("Security Checks: 119 checks listed (no ACS namespace in the gather: H1-H3 are not); the Secrets of kube-system (A1) and the APIServices (G4, F12) are left out on purpose and the Compliance Operator's results (K1) are not in a default gather - "
          "'Not in this must-gather', never Pass; the audit-log checks are links to the Audit page, not verdicts",
          len(sec) == 119 and sorted(n for n, t in sec.items() if t == "Not in this must-gather") == ["A1", "F12", "G4", "K1"] and not any(n.startswith("H") for n in sec) and sec.get("D10") == "Not applicable"
          and sorted(n for n, t in sec.items() if t == "On the Audit page") == ["I1", "I2", "I3", "I4", "L1", "L2", "L3", "L4", "L5", "L6"], str({n: t for n, t in sec.items() if t != "Violation"}))
    NEW = ("X5", "X6", "X7", "X8", "X9", "X10", "A8", "A9", "A10", "A11", "A12", "R1", "R2", "R3", "R4", "R5", "R6", "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "F7", "F8", "F9", "F10", "D8", "C7")
    check("Security Checks: the checks beyond the StackRox checklist are flagged by what is planted for them - the workload (X5-X10), the identity providers and OAuth client (A9-A12), a token Secret (A8), RBAC (R1-R6), "
          "the KubeletConfig and the custom MachineConfig (N1-N8), the IngressController (F7, F8), a Service with an external IP (F9), no project template (D8), the registry's route (C7)",
          all(sec.get(c) == "Violation" for c in NEW), str({c: sec.get(c) for c in NEW if sec.get(c) != "Violation"}))
    r1 = d["sec_rbac"][""]["R1"]
    r1_tables = {t["title"]: t for t in r1["_detail"]["tables"]}
    check("RBAC: R1 finds the planted user and default service account (2) and shows the platform's own cluster-admins beside them, marked Platform (by design) at Info level - system:masters and the operator's service account "
          "of openshift-example-operator, with its namespace; they are not counted",
          r1["_row"]["found"] == 2 and r1_tables["Found"]["total"] == 2 and sorted((r[0], r[2], r[4]) for r in r1_tables.get("Platform (by design)", {}).get("rows", [])) == [
              ("", "cluster-admin", "Group system:masters is cluster-admin"), ("openshift-example-operator", "example-operator-admin", "ServiceAccount openshift-example-operator/example-operator is cluster-admin")]
          and all(r[5] == {"badge": "info", "text": "Platform (by design)"} for r in r1_tables["Platform (by design)"]["rows"]), str(r1["_detail"]["tables"])[:600])
    tracked = (d.get("sec_tracked") or {}).get("", {})
    eso = tracked.get("CVE-2026-130877") or {"_state": {}, "status": {"mitigations": [], "checked": []}, "spec": {"sources": []}}
    check("Security > Tracked Issues: CVE-2026-130877 is Affected - External Secrets Operator installed through OLM Classic, role aggregation not turned off (planted); the OpenShift release is shown, not judged; "
          "the group page counts 1 of 1 and lists it",
          sorted(tracked) == ["CVE-2026-130877"] and eso["_state"]["text"] == "Affected" and eso["_state"]["kind"] == "bad"
          and [(m["state"]) for m in eso["status"]["mitigations"]] == ["Not seen"] and any(c["what"] == "OpenShift" and c["found"] == "4.16.12" for c in eso["status"]["checked"])
          and eso["spec"]["sources"] == ["https://access.redhat.com/security/cve/CVE-2026-130877", "https://access.redhat.com/security/vulnerabilities/RHSB-2026-022"]
          and (d["security"].get("tracked") or {}).get("affected") == 1 and any(f["title"] == "Tracked Issues: CVE-2026-130877: affected" and f["severity"] == "bad" for f in d["security"]["findings"]), str(eso["_state"]))
    check("RBAC and Node Configuration: a page each, the checks by ID", sorted(d["sec_rbac"][""]) == [f"R{i}" for i in range(1, 7)] and sorted(d["sec_nodes"][""]) == [f"N{i}" for i in range(1, 9)])
    check("Security Checks: the planted configuration is flagged - no encryption at rest (B2), an HTPasswd provider (A3), a CORS pattern that matches anything (B4), an insecure registry (C1), a permissive custom SCC (A6)",
          all(sec.get(c) == "Violation" for c in ("B2", "A3", "B4", "C1", "A6")), str({c: sec.get(c) for c in ("B2", "A3", "B4", "C1", "A6")}))
    demo = (d["sec_workloads"] or {}).get("sec-demo") or {}
    check("Workload Security: sec-demo is 4 workloads (node-agent's 3 pods are one row); legacy-admin High with 20 or more findings (planted), frontend without a warning; no planted environment value on the page",
          sorted(demo) == ["frontend", "legacy-admin", "node-agent", "sec-report"] and demo["legacy-admin"]["_state"]["text"] == "High" and demo["legacy-admin"]["_row"]["found"] >= 20 and demo["node-agent"]["_row"]["pods"] == 3
          and demo["frontend"]["_state"]["kind"] not in ("bad", "warn") and "PLACEHOLDER-env-marker" not in json.dumps(d["sec_workloads"]), str({n: (o["_state"], o["_row"]) for n, o in demo.items()}))


def mock_image_dir(directory):
    for e in os.listdir(directory):
        if e.startswith("quay-io") and os.path.isdir(os.path.join(directory, e)):
            return e
    return ""


def verify_socket_processes(directory):
    """Every process a socket of ss / netstat names is a row of each ps capture, under that name - a socket's "Open
    the process" (Network > Connections) must find it on System > Processes - and every parent `ps alxwww` names is
    a process of the listing."""
    def read(rel):
        try:
            with open(os.path.join(directory, rel), errors="replace") as f:
                return f.read()
        except OSError:
            return ""
    cited = {}
    for name, pid in re.findall(r'\("([^"]+)",pid=(\d+)', read("sos_commands/networking/ss_-peaonmi")):
        cited.setdefault(pid, set()).add(name)
    for pid, name in re.findall(r"\s(\d+)/(\S+)", read("sos_commands/networking/netstat_-W_-neopa")):
        cited.setdefault(pid, set()).add(name)
    report = os.path.basename(directory)
    for label, rel, pid_col, cmd_col in (("ps auxwwwm", "sos_commands/process/ps_auxwwwm", 1, 10), ("ps auxZww", "sos_commands/selinux/ps_auxZww", 2, 11),
                                         ("ps alxwww", "sos_commands/process/ps_alxwww", 2, 12)):
        rows = {}
        for line in read(rel).splitlines()[1:]:
            parts = line.split(None, cmd_col)
            if len(parts) > cmd_col and parts[pid_col].isdigit():
                rows[parts[pid_col]] = parts[cmd_col]
        if not rows:
            continue
        # a socket shows the kernel's name of the process (15 characters); ps shows the command line ("sshd: user [priv]", "-bash")
        missing = sorted(f"{'/'.join(sorted(names))} pid {pid}" for pid, names in cited.items() if pid not in rows or not any(n[:15] in rows[pid] for n in names))
        check(f"{report}: the {len(cited)} processes its sockets name are all rows of {label}, under that name", bool(cited) and not missing, ", ".join(missing))
        if label == "ps alxwww":
            parents = {line.split()[2]: line.split()[3] for line in read(rel).splitlines()[1:] if len(line.split()) > 12}
            orphans = sorted(f"{pid} (parent {ppid})" for pid, ppid in parents.items() if ppid != "0" and ppid not in parents)
            check(f"{report}: every parent ps alxwww names is a process of the listing", not orphans, ", ".join(orphans))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=os.path.join(HERE, "out"))
    ap.add_argument("--large", action="store_true", help="also walk every tab of the --large sosreport (no finding checks)")
    args = ap.parse_args(argv)
    out = os.path.abspath(os.path.expanduser(args.out))
    sos = os.path.join(out, "sosreport-web-01-2026-10-13-abcdef")
    mg = os.path.join(out, "must-gather.local.1234567890")
    if not (os.path.isdir(sos) and os.path.isdir(mg)):
        print(f"Generate first: python3 {os.path.join(HERE, 'generate.py')}")
        return 1

    client = make_client()
    # The report list the page shows for this folder
    r = client.post("/list_reports", json={"directory": out})
    listed = {x["name"]: x["type"] for x in (r.get_json() or {}).get("reports", [])}
    print(f"== /list_reports for {out}")
    check("list_reports: both mocks are found with the right type", listed.get(os.path.basename(sos)) == "sosreport" and listed.get(os.path.basename(mg)) == "mustgather", str(listed))

    verify_sosreport(client, sos)
    for entry in sorted(os.listdir(out)):
        if entry.startswith("sosreport-") and os.path.isfile(os.path.join(out, entry, "sos_commands", "process", "ps_auxwwwm")):
            verify_socket_processes(os.path.join(out, entry))
    verify_mustgather(client, mg)
    if args.large:
        large = os.path.join(out, "sosreport-web-02-2026-10-13-bigjrnl")
        if os.path.isdir(large):
            print(f"\n== large sosreport: {large}")
            import time
            t0 = time.time()
            res = walk_tabs(client, "sosreport", large)
            check_tabs("sosreport", res)
            lvd = res["log_viewer"]["data"]
            jpath = next(l["path"] for l in lvd["available_logs"] if l["type"] == "system")
            t1 = time.time()
            rr = client.post("/parse_log_viewer_stream", json={"directory": large, "start_date": lvd["date_range"]["start"], "end_date": lvd["date_range"]["end"], "log_paths": [jpath]})
            n = sum(len(json.loads(c[6:]).get("entries", [])) for c in rr.get_data(as_text=True).split("\n\n") if c.startswith("data: "))
            check(f"large: journal streams {n} entries in {time.time() - t1:.1f}s (all tabs parsed in {t1 - t0:.1f}s)", n >= 40000)
        else:
            print("(no --large sosreport generated; skipping)")

    print(f"\n{passes} checks passed, {len(failures)} failed, {len(known)} known parser bugs")
    for f in failures:
        print(f"  - {f}")
    for k in known:
        print(f"  known: {k}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
