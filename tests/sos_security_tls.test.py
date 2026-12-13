#!/usr/bin/env python3
"""
Security > Web Server TLS of a sosreport (backend/parsers/sosreport/sec_tls.py, the checks T1-T3 of
_seccheck.py), on made-up reports and on the mock sosreport (tests/fixtures/diagnostics-mock), through the real
Flask blueprint:

 1. The catalogue: T1-T3 on a page of their own, the source "Jacarium", the references as verified - NIST SP 800-52
    Rev. 2 by section (3.1, 3.3.1, 3.7, 3.4.1.1), RFC 8996 - in the row, the hover text and the
    detail; the page is registered with an icon the sidebar maps and is the two lines over the shared kinds page.
 2. The mock: the planted httpd virtual host (SSLProtocol all -SSLv3, RC4 and 3DES, compression, insecure
    renegotiation) and nginx server (ssl_protocols TLSv1 TLSv1.1 TLSv1.2) are named with their files, the stock
    ssl.conf is not; the quiet mock passes, and says that the crypto policy decides (S8).
 3. httpd: SSLProtocol as mod_ssl reads it (all, + and -, a bare name replaces); a virtual host takes the main
    server's value and overrides it; Include and IncludeOptional with wildcards, relative to the server root, never
    outside the report; <IfModule> counts, <Directory> does not; a virtual host without SSLEngine on is no TLS
    server; conf.d alone (no httpd.conf); Debian's layout with sites-enabled as symbolic links.
 4. nginx: `nginx -T` wins over the files; include with wildcards (conf.d, default.d inside a server); the http
    block's value reaches a server, the server's own wins; only a server that listens with ssl; a stream server;
    quotes and comments.
 5. HAProxy: ssl-min-ver and force-* of a bind line with ssl, ssl-default-bind-options, ciphers; a bind line without
    ssl is no TLS server; no line of the file is ever shown (a password in it stays out).
 6. The cipher list as OpenSSL reads it: !name for good, -name for what came before, +name only reorders; suite
    names and keywords; NULL, anonymous and export suites are High; mod_ssl's own !aNULL:!eNULL:!EXP.
 7. "Not set": with a crypto policy in the report it is a pass that names the policy and S8; without one the
    versions are not judged (the policy's files are what is missing) - except for an nginx whose own default is
    already TLS 1.2 and 1.3 (1.27.3 and later). PROFILE=SYSTEM is never a violation.
 8. Private keys: no check looks for one (the old T4 is gone) and none is ever opened - a file named or beginning
    like a key or a certificate is never read as configuration, whatever includes it; nothing of a key under
    etc/nginx is in any result, not even its name.
 9. Missing data: a report that holds nothing leaves T1-T3 unjudged with the files looked for; a package list
    without httpd, nginx and haproxy makes them not applicable; a server that is installed but whose configuration
    is not in the report is "not in this sosreport", never a pass - also beside a server that was read; a server
    without any TLS is not applicable.
10. The page through /load_tab and /get_tab_data: the rows, the Findings, the buttons (to the crypto policy check),
    the Security Checks page and the group page; no log is read.

Needs the backend venv (Flask); run-all.sh picks it up as a .test.py. Every name and address is made up; the "keys"
are placeholders written by this test - a PEM header over text that is no key material.
"""
import json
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
import mock_sos_security  # noqa: E402
import mock_sosreport  # noqa: E402
from parsers.sosreport import _seccheck as sc  # noqa: E402
from parsers.sosreport import sec_checks, sec_tls, security  # noqa: E402

WORK = tempfile.mkdtemp(prefix="diag-sos-security-tls-")
results = []
IDS = ["T1", "T2", "T3"]
DASHES = "-" * 5
KEY_BODY = "made-up-placeholder-not-key-material-0f7c"
RPMS = "kernel-5.14.0-427.13.1.el9_4.x86_64    Thu 01 Oct 2026 08:00:00 AM UTC\nbash-5.1.8-9.el9.x86_64    Thu 01 Oct 2026 08:00:00 AM UTC\n"
POLICY = {"etc/crypto-policies/state/current": "DEFAULT\n"}


def pem(kind=""):
    """A placeholder with the first line of a PEM private key - put together here, so no line of this file is one."""
    return f"{DASHES}BEGIN {kind}PRIVATE" + f" KEY{DASHES}\n" + ("Proc-Type: 4,ENCRYPTED\n" if kind == "RSA-OLD " else "") + f"{KEY_BODY}\n{DASHES}END {kind}PRIVATE" + f" KEY{DASHES}\n"


def check(label, ok, detail=""):
    results.append((label, bool(ok)))
    print(("  ok    " if ok else "  FAIL  ") + label + (f": {str(detail)[:1400]}" if detail and not ok else ""))


def write(root, rel, body):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        f.write(body)


def fresh(name, files=None):
    root = os.path.join(WORK, name)
    shutil.rmtree(root, ignore_errors=True)
    write(root, "version.txt", "sosreport: 4.7.0\n")
    for rel, body in (files or {}).items():
        write(root, rel, body)
    return root


def run(name, files=None):
    return {r["id"]: r for r in sec_tls.evaluate(fresh(name, files))}


def found(res):
    return [(i["name"], i["what"], i["where"]) for i in res["items"]]


def verdicts(res):
    return [res[c]["verdict"] for c in IDS]


def vhost(body, addr="*:443", name="shop.example.com"):
    return f"<VirtualHost {addr}>\n    ServerName {name}\n    SSLEngine on\n{body}\n</VirtualHost>\n"


def httpd(conf_d, main="", policy=True):
    files = {"etc/httpd/conf/httpd.conf": f"ServerRoot \"/etc/httpd\"\nListen 80\n{main}\nIncludeOptional conf.d/*.conf\n"}
    files.update({f"etc/httpd/conf.d/{n}": body for n, body in conf_d.items()})
    files.update(POLICY if policy else {})
    return files


def nginx(servers, http="", policy=True, extra=None):
    files = {"etc/nginx/nginx.conf": f"events {{ }}\nhttp {{\n{http}\n    include /etc/nginx/conf.d/*.conf;\n}}\n"}
    files.update({f"etc/nginx/conf.d/{n}": body for n, body in servers.items()})
    files.update(POLICY if policy else {})
    files.update(extra or {})
    return files


def client():
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "diagnostics-sos-security-tls-test"
    return app.test_client()


def post(c, route, directory, tab, sub_tab=None):
    body = {"directory": directory, "report_type": "sosreport", "tab": tab}
    if sub_tab:
        body["sub_tab"] = sub_tab
    r = c.post(route, json=body)
    return r.status_code, (r.get_json() or {})


try:
    print("the catalogue")
    C = sc.CHECKS
    check("1. T1-T3 are the checks of Web Server TLS, a page of its own after Firewall & Exposure (Web Access Logs follows it), all Medium; there is no check of private keys in the report (no T4)",
          [cid for cid, c in C.items() if c["area"] == "sec_tls"] == IDS and list(sc.AREAS)[-2:] == ["sec_tls", "sec_web"] and sc.AREAS["sec_tls"] == "Web Server TLS"
          and [C[c]["severity"] for c in IDS] == ["Medium", "Medium", "Medium"] and "T4" not in C and not any("T1552.004" in ref for c in IDS for ref in C[c]["refs"]) and all(C[c]["look"] and C[c]["secure"] and C[c]["fix"] and C[c]["more"] for c in IDS))
    check("1. the references as verified: NIST SP 800-52 Rev. 2 3.1 (protocol versions), 3.3.1 (cipher suites), 3.7 and 3.4.1.1 (compression, renegotiation), RFC 8996",
          C["T1"]["refs"] == ["NIST SP 800-52 Rev. 2 3.1 (Protocol Version Support)", "RFC 8996 (Deprecating TLS 1.0 and TLS 1.1)"] and C["T2"]["refs"] == ["NIST SP 800-52 Rev. 2 3.3.1 (Cipher Suites)"]
          and C["T3"]["refs"] == ["NIST SP 800-52 Rev. 2 3.7 (Compression Methods)", "NIST SP 800-52 Rev. 2 3.4.1.1 (Renegotiation Indication)"],
          [C[c]["refs"] for c in IDS])
    check("1. the reference column and an id's hover text; the other sources' short forms are as they were",
          [sc.reference_short(c) for c in IDS] == ["SP 800-52r2 3.1 · RFC 8996", "SP 800-52r2 3.3.1", "SP 800-52r2 3.7, 3.4.1.1"]
          and sc.id_hint("T1") == "T1 · Jacarium check: Web server accepts SSL 3.0, TLS 1.0 or TLS 1.1 (NIST SP 800-52 Rev. 2 3.1 (Protocol Version Support); RFC 8996 (Deprecating TLS 1.0 and TLS 1.1))"
          and sc.reference_short("S13") == "NIST IR 8547 4.1.2" and sc.reference_short("S1") == "CIS 5.1.20 · T1078.003", [sc.reference_short(c) for c in IDS])
    reg = lv.PARSERS["sosreport"]["security"]["sub_tabs"]
    jsx = open(os.path.join(REPO, "src", "components", "DiagnosticsPage.jsx")).read()
    tpl = open(os.path.join(BACKEND, "templates", "tabs", "sosreport_sec_tls.html")).read()
    check("1. the page is registered in the Security group after Firewall & Exposure, on its own parser, with an icon the sidebar maps and no other page of the group has; its template is the two lines over the shared kinds page",
          list(reg)[-4:-2] == ["sec_firewall", "sec_tls"] and reg["sec_tls"] == {"module": "parsers.sosreport.sec_tls", "icon": "fas fa-certificate", "label": "Web Server TLS"} and "'fas fa-certificate'" in jsx
          and [v["icon"] for v in reg.values()].count("fas fa-certificate") == 1 and '{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}\n' in tpl and "<style" not in tpl and "<script" not in tpl, reg.get("sec_tls"))
    check("1. the parser carries no markup and is one of the pages Security Checks evaluates", sec_tls in sec_checks.AREA_MODULES and not any(t in open(os.path.join(BACKEND, "parsers", "sosreport", "sec_tls.py")).read() for t in ("<div", "<span", "<table")))

    print("the mock")
    planted, quiet = os.path.join(WORK, "planted"), os.path.join(WORK, "quiet")
    mock_sosreport.build(planted)
    mock_sosreport.build(quiet, quiet=True)
    P = {r["id"]: r for r in sec_tls.evaluate(planted)}
    Q = {r["id"]: r for r in sec_tls.evaluate(quiet)}
    VH, NG = f"{mock_sos_security.TLS_HTTPD_VHOST} (*:443)", f"{mock_sos_security.TLS_NGINX_SERVER} (8443)"
    check("2. planted T1: the httpd virtual host (SSLProtocol all -SSLv3 leaves TLS 1.0 and 1.1 on) and the nginx server (ssl_protocols TLSv1 TLSv1.1 TLSv1.2), each with the file the line stands in; Medium",
          found(P["T1"]) == [(VH, "SSLProtocol all -SSLv3: TLS 1.0 and TLS 1.1 are enabled", f"etc/httpd/conf.d/{mock_sos_security.TLS_HTTPD_VHOST}.conf"),
                             (NG, "ssl_protocols TLSv1 TLSv1.1 TLSv1.2: TLS 1.0 and TLS 1.1 are enabled", f"etc/nginx/conf.d/{mock_sos_security.TLS_NGINX_SERVER}.conf")] and P["T1"]["severity"] == "Medium", found(P["T1"]))
    check("2. planted T1's note: three TLS servers read, nginx from `nginx -T`; the stock ssl.conf sets no version - the crypto policy (LEGACY with two subpolicies here) decides (S8) - and is not listed",
          P["T1"]["note"].startswith("3 TLS servers read (2 httpd virtual hosts, 1 nginx server) in 7 files from etc/httpd/conf/httpd.conf, sos_commands/nginx/nginx_-T")
          and P["T1"]["note"].endswith("the versions are not set for _default_:443: the system crypto policy (LEGACY:SHA1:EXAMPLE-COMPAT) decides (S8)"), P["T1"]["note"])
    check("2. planted T2: RC4-SHA and DES-CBC3-SHA of the virtual host (Medium); nginx's PROFILE=SYSTEM and ssl.conf's are left to the policy",
          [(n, w) for n, w, _f in found(P["T2"])] == [(VH, "SSLCipherSuite names RC4-SHA: RC4"), (VH, "SSLCipherSuite names DES-CBC3-SHA: 3DES")] and P["T2"]["severity"] == "Medium"
          and "PROFILE=SYSTEM, for _default_:443, api.example.net (8443)" in P["T2"]["note"] and "(S8)" in P["T2"]["note"], (found(P["T2"]), P["T2"]["note"]))
    check("2. planted T3: SSLCompression on and SSLInsecureRenegotiation on of the virtual host; the three checks are all there is",
          [w.split(":")[0] for _n, w, _f in found(P["T3"])] == ["SSLCompression on", "SSLInsecureRenegotiation on"] and all(n == VH for n, _w, _f in found(P["T3"])) and sorted(P) == IDS, (found(P["T3"]), sorted(P)))
    check("2. quiet: all three pass; the notes say what was read and that the crypto policy (FIPS) decides the versions and the list (S8)",
          verdicts(Q) == ["pass"] * 3 and "the versions are not set for _default_:443: the system crypto policy (FIPS) decides (S8)" in Q["T1"]["note"]
          and "is PROFILE=SYSTEM, for _default_:443" in Q["T2"]["note"] and "(FIPS) decides (S8)" in Q["T2"]["note"], [Q[c]["note"] for c in IDS])

    print("httpd")
    proto = sec_tls.httpd_old_protocols
    check("3. SSLProtocol as mod_ssl reads it: all is every TLS version, -name removes, +name adds, a bare name replaces what stood before it; names in any case",
          proto("all -SSLv3") == ["TLS 1.0", "TLS 1.1"] and proto("all") == ["TLS 1.0", "TLS 1.1"] and proto("all -SSLv3 -TLSv1 -TLSv1.1") == [] and proto("-all +TLSv1.2 +TLSv1.3") == [] and proto("TLSv1.2") == []
          and proto("ALL -tlsv1") == ["TLS 1.1"] and proto("+SSLv3 +TLSv1.2") == ["SSL 3.0"] and proto("+TLSv1 TLSv1.2") == [] and proto("TLSv1.2 +TLSv1.1") == ["TLS 1.1"] and proto("SSLv3 TLSv1") == ["TLS 1.0"])
    r = run("h-ssl3", httpd({"a.conf": vhost("    SSLProtocol +SSLv3 +TLSv1.2")}))
    check("3. SSL 3.0 raises T1 to High", r["T1"]["verdict"] == "violation" and r["T1"]["severity"] == "High" and found(r["T1"])[0][1] == "SSLProtocol +SSLv3 +TLSv1.2: SSL 3.0 is enabled", found(r["T1"]))
    r = run("h-inherit", httpd({"a.conf": vhost("", name="a.example.com") + vhost("    SSLProtocol -all +TLSv1.2 +TLSv1.3\n    SSLCompression off", name="b.example.com")},
                               main="SSLProtocol all -SSLv3\nSSLCipherSuite HIGH:3DES\nSSLCompression on"))
    check("3. a virtual host takes the main server's SSLProtocol, SSLCipherSuite and SSLCompression (read from httpd.conf) and its own values win",
          found(r["T1"]) == [("a.example.com (*:443)", "SSLProtocol all -SSLv3: TLS 1.0 and TLS 1.1 are enabled", "etc/httpd/conf/httpd.conf")]
          and [n for n, _w, _f in found(r["T2"])] == ["a.example.com (*:443)", "b.example.com (*:443)"] and [n for n, _w, _f in found(r["T3"])] == ["a.example.com (*:443)"], (found(r["T1"]), found(r["T2"]), found(r["T3"])))
    files = httpd({"ssl.conf": "<IfModule mod_ssl.c>\n" + vhost("    SSLProtocol all -SSLv3 \\\n        -TLSv1\n    <Directory /var/www>\n        SSLCipherSuite RC4-SHA\n    </Directory>\n    Include conf.d/extra/*.inc\n    Include /etc/httpd/local/more.conf\n"
                                                                    "    IncludeOptional conf.d/none/*.conf\n    Include ../../../outside.conf\n    Include /etc/httpd/conf.d/tls.key") + "</IfModule>\n",
                   "plain.conf": "<VirtualHost *:80>\n    ServerName plain.example.com\n    SSLProtocol SSLv3\n    SSLCipherSuite RC4-SHA\n</VirtualHost>\n",
                   "extra/ciphers.inc": "SSLCipherSuite \"SSL\" \"ECDHE-RSA-AES128-GCM-SHA256:RC4-MD5\"\nsslciphersuite TLSv1.3 TLS_AES_128_GCM_SHA256\n", "tls.key": "SSLProtocol SSLv3\n"})
    files["etc/httpd/local/more.conf"] = "SSLInsecureRenegotiation On\n"
    write(WORK, "outside.conf", "SSLProtocol SSLv3\n")           # beside the report, where ../../../outside.conf points: never read
    r = run("h-include", files)
    conf = sec_tls.httpd_config(sc.Report(os.path.join(WORK, "h-include")))
    check("3. Include and IncludeOptional: a wildcard, a path relative to the server root, an absolute path - read inside the virtual host that includes them; a path out of the report and a file named like a key are not read",
          conf["files"] == ["etc/httpd/conf/httpd.conf", "etc/httpd/conf.d/plain.conf", "etc/httpd/conf.d/ssl.conf", "etc/httpd/conf.d/extra/ciphers.inc", "etc/httpd/local/more.conf"], conf["files"])
    check("3. a continued line is one directive (all -SSLv3 -TLSv1: TLS 1.1 is left); <IfModule> counts, a <Directory>'s cipher list does not; the list of the included file is judged without its \"SSL\" word, the TLS 1.3 list is not; "
          "a virtual host without SSLEngine on is no TLS server whatever it says",
          found(r["T1"]) == [("shop.example.com (*:443)", "SSLProtocol all -SSLv3 -TLSv1: TLS 1.1 is enabled", "etc/httpd/conf.d/ssl.conf")]
          and found(r["T2"]) == [("shop.example.com (*:443)", "SSLCipherSuite names RC4-MD5: RC4 and MD5", "etc/httpd/conf.d/extra/ciphers.inc")]
          and found(r["T3"]) == [("shop.example.com (*:443)", "SSLInsecureRenegotiation on: renegotiation with clients that lack the fix for CVE-2009-3555", "etc/httpd/local/more.conf")]
          and r["T1"]["note"].startswith("1 TLS server read (1 httpd virtual host) in 5 files"), (found(r["T1"]), found(r["T2"]), found(r["T3"]), r["T1"]["note"]))
    r = run("h-confd", dict(POLICY, **{"etc/httpd/conf.d/ssl.conf": vhost("    SSLProtocol TLSv1.1 +TLSv1.2", addr="_default_:443", name="www.example.net")}))
    check("3. conf.d alone, without httpd.conf (a report cut down): still read", found(r["T1"]) == [("www.example.net (_default_:443)", "SSLProtocol TLSv1.1 +TLSv1.2: TLS 1.1 is enabled", "etc/httpd/conf.d/ssl.conf")], found(r["T1"]))
    deb = fresh("h-debian", dict(POLICY, **{"etc/apache2/apache2.conf": "ServerRoot \"/etc/apache2\"\nIncludeOptional mods-enabled/*.conf\nIncludeOptional sites-enabled/*.conf\n",
                                            "etc/apache2/mods-available/ssl.conf": "<IfModule mod_ssl.c>\n    SSLProtocol all -SSLv3\n    SSLCipherSuite HIGH:!aNULL\n</IfModule>\n",
                                            "etc/apache2/sites-available/default-ssl.conf": "<VirtualHost _default_:443>\n    SSLEngine on\n</VirtualHost>\n",
                                            "etc/apache2/ssl/site.key": pem()}))
    for kind in ("mods", "sites"):
        os.makedirs(os.path.join(deb, f"etc/apache2/{kind}-enabled"))
    os.symlink("../mods-available/ssl.conf", os.path.join(deb, "etc/apache2/mods-enabled/ssl.conf"))
    os.symlink("../sites-available/default-ssl.conf", os.path.join(deb, "etc/apache2/sites-enabled/default-ssl.conf"))
    os.symlink("/etc/hostname", os.path.join(deb, "etc/apache2/sites-enabled/outside.conf"))        # leaves the report: never followed
    r = {x["id"]: x for x in sec_tls.evaluate(deb)}
    check("3. Debian's layout: apache2.conf with mods-enabled and sites-enabled as symbolic links into the report (one that leaves it is not followed); the main server's SSLProtocol reaches the virtual host; the key under etc/apache2 is in no result",
          found(r["T1"]) == [("_default_:443", "SSLProtocol all -SSLv3: TLS 1.0 and TLS 1.1 are enabled", "etc/apache2/mods-enabled/ssl.conf")] and r["T2"]["verdict"] == "pass"
          and "site.key" not in json.dumps(r) and KEY_BODY not in json.dumps(r) and "outside" not in json.dumps(r), (found(r["T1"]), r["T2"]))

    print("nginx")
    site = lambda body, listen="443 ssl", name="api.example.net": f"server {{\n    listen {listen};\n    server_name {name} alt.example.net;\n{body}\n}}\n"   # noqa: E731
    dump = ("nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\n# configuration file /etc/nginx/nginx.conf:\nevents { }\nhttp {\n    ssl_protocols TLSv1.2 TLSv1.3;\n    include /etc/nginx/conf.d/*.conf;\n}\n"
            "# configuration file /etc/nginx/conf.d/api.conf:\n" + site("    ssl_ciphers \"ECDHE-RSA-AES128-GCM-SHA256:DES-CBC3-SHA\"; # old clients"))
    r = run("n-dump", nginx({"api.conf": site("    ssl_protocols SSLv3 TLSv1;")}, extra={"sos_commands/nginx/nginx_-T": dump}))
    check("4. `nginx -T` wins over the files (what the files say is not what nginx loaded): the http block's ssl_protocols reaches the server - T1 passes; the quoted ssl_ciphers with a comment behind it is read - 3DES",
          r["T1"]["verdict"] == "pass" and "from sos_commands/nginx/nginx_-T" in r["T1"]["note"] and found(r["T2"]) == [("api.example.net (443)", "ssl_ciphers names DES-CBC3-SHA: 3DES", "etc/nginx/conf.d/api.conf")], (r["T1"], found(r["T2"])))
    files = nginx({"a.conf": site("    include /etc/nginx/default.d/*.conf;\n    location / { return 200 \"ok;{}\"; }", listen="[::]:8443 ssl http2", name="a.example.net"),
                   "b.conf": site("    ssl_protocols TLSv1.2 TLSv1.3;", name="b.example.net") + site("    ssl_protocols SSLv3;", listen="80", name="plain.example.net"),
                   "c.conf": "server {\n    listen 443 quic reuseport;\n    listen 443 ssl;\n    ssl_ciphers 'HIGH:!aNULL:!MD5';\n}\n", "d.conf.disabled": site("    ssl_protocols SSLv2;", name="off.example.net")},
                  http="    ssl_protocols TLSv1 TLSv1.2; # the old default\n    ssl_ciphers HIGH:aNULL;")
    files["etc/nginx/default.d/tls.conf"] = "ssl_ciphers ECDHE-RSA-AES256-GCM-SHA384;\n"
    files["etc/nginx/nginx.conf"] += "stream {\n    server {\n        listen 993 ssl;\n        ssl_protocols TLSv1.1 TLSv1.2;\n        proxy_pass 127.0.0.1:143;\n    }\n}\n"
    r = run("n-files", files)
    check("4. the files, with their includes read where they stand (conf.d/*.conf in http, default.d/*.conf in a server; a file the wildcard does not match is not read): the http block's ssl_protocols reaches the servers "
          "that set none, a server's own wins, a server that does not listen with ssl is no TLS server, a stream server is one",
          found(r["T1"]) == [("a.example.net ([::]:8443)", "ssl_protocols TLSv1 TLSv1.2: TLS 1.0 is enabled", "etc/nginx/nginx.conf"), ("no server_name (443, 443)", "ssl_protocols TLSv1 TLSv1.2: TLS 1.0 is enabled", "etc/nginx/nginx.conf"),
                             ("no server_name (993)", "ssl_protocols TLSv1.1 TLSv1.2: TLS 1.1 is enabled", "etc/nginx/nginx.conf")]
          and r["T1"]["note"].startswith("4 TLS servers read (3 nginx servers, 1 nginx stream server) in 5 files from etc/nginx/nginx.conf"), (found(r["T1"]), r["T1"]["note"]))
    check("4. ssl_ciphers the same way: the http block's HIGH:aNULL is b's (High: no authentication), a's list comes from default.d, c's own is nginx's default; without a package list T3 cannot tell whether there is an httpd: not judged",
          found(r["T2"]) == [("b.example.net (443)", "ssl_ciphers names aNULL: no authentication (anonymous key exchange)", "etc/nginx/nginx.conf")] and r["T2"]["severity"] == "High"
          and r["T3"]["verdict"] == "missing" and r["T3"]["what"] == "No httpd configuration in this sosreport", (found(r["T2"]), r["T3"]))
    toks = sec_tls.nginx_tokens('a "b c;{" \'d\\\'e\' ${var}x; # gone }\nlast { }')
    check("4. the tokens: a quoted string is one word whatever it holds, ${name} stays in its word, a comment ends at the line",
          toks == [("w", "a"), ("w", "b c;{"), ("w", "d'e"), ("w", "${var}x"), (";", ""), ("w", "last"), ("{", ""), ("}", "")], toks)

    print("HAProxy")
    cfg = ("global\n    log 127.0.0.1 local2\n    ssl-default-bind-ciphers PROFILE=SYSTEM\n    ssl-default-bind-options ssl-min-ver TLSv1.1 no-tls-tickets\n\ndefaults\n    mode http\n\n"
           "frontend www\n    bind *:80\n    bind *:443 ssl crt /etc/haproxy/certs/www.pem alpn h2,http/1.1\n    bind 192.0.2.10:8443 ssl crt /etc/haproxy/certs/old.pem ssl-min-ver TLSv1.0 ciphers ECDHE-RSA-AES128-GCM-SHA256:RC4-SHA\n"
           "    default_backend app\n\nlisten admin\n    bind 127.0.0.1:9443 ssl crt /etc/haproxy/certs/admin.pem force-tlsv12\n    stats auth admin:made-up-haproxy-password\n\n"
           "backend app\n    server app1 192.0.2.21:8443 ssl verify none force-tlsv10\n")
    r = run("x-haproxy", dict(POLICY, **{"etc/haproxy/haproxy.cfg": cfg, "etc/haproxy/conf.d/extra.cfg": "frontend extra\n    bind :::8444 v4v6 ssl crt /etc/haproxy/certs/extra.pem force-sslv3\n"}))
    check("5. a bind line with ssl: its own ssl-min-ver or force-* (SSL 3.0: High), else ssl-default-bind-options' (read from the file that sets it); force-tlsv12 is fine; a bind line without ssl and a server line are not judged",
          found(r["T1"]) == [("frontend www (*:443)", "ssl-default-bind-options ssl-min-ver TLSv1.1: TLS 1.1 is enabled", "etc/haproxy/haproxy.cfg"),
                             ("frontend www (192.0.2.10:8443)", "ssl-min-ver TLSv1.0: TLS 1.0 and TLS 1.1 are enabled", "etc/haproxy/haproxy.cfg"),
                             ("frontend extra (:::8444)", "force-sslv3: SSL 3.0 is enabled", "etc/haproxy/conf.d/extra.cfg")] and r["T1"]["severity"] == "High"
          and r["T1"]["note"].startswith("4 TLS servers read (4 HAProxy binds) in 2 files from etc/haproxy/haproxy.cfg"), (found(r["T1"]), r["T1"]["note"]))
    check("5. ciphers of a bind line (RC4-SHA); the others take ssl-default-bind-ciphers PROFILE=SYSTEM - the policy decides; T3 does not apply without httpd in the package list ... which this report does not have: not judged",
          found(r["T2"]) == [("frontend www (192.0.2.10:8443)", "ciphers names RC4-SHA: RC4", "etc/haproxy/haproxy.cfg")] and "PROFILE=SYSTEM, for frontend www (*:443), listen admin (127.0.0.1:9443), frontend extra (:::8444)" in r["T2"]["note"]
          and r["T3"]["verdict"] == "missing", (found(r["T2"]), r["T2"]["note"], r["T3"]))
    check("5. no line of haproxy.cfg is shown: the stats password and the certificate paths are in no result", "made-up-haproxy-password" not in json.dumps(r) and "certs/" not in json.dumps(r))
    r = run("x-haproxy-ok", {"etc/haproxy/haproxy.cfg": "global\n    ssl-default-bind-ciphers PROFILE=SYSTEM\nfrontend www\n    bind *:443 ssl crt /etc/haproxy/certs/www.pem\n", "installed-rpms": RPMS + "haproxy-2.4.22-3.el9_3.x86_64    Thu 01 Oct 2026\n"})
    check("5. a bind line that names no version (HAProxy's own minimum) passes, without a crypto policy too; T3 does not apply (no httpd in the package list)", verdicts(r) == ["pass", "pass", "na"]
          and r["T3"]["note"] == "httpd is not installed (no httpd or apache2 package in installed-rpms); nginx and HAProxy have no such switch", (verdicts(r), r["T3"]["note"]))

    print("the cipher list")
    weak = lambda spec, gone=(): [(n, sev) for n, _w, sev in sec_tls.weak_ciphers(spec, gone)]   # noqa: E731
    check("6. names and keywords: RC4, 3DES (DES-CBC3, 3DES_EDE), single DES, MD5, IDEA, LOW are Medium; NULL, anonymous and export suites are High; AEAD and CBC-SHA suites are not listed",
          weak("ECDHE-RSA-AES128-GCM-SHA256:AES128-SHA:RC4:DES-CBC3-SHA:TLS_RSA_WITH_3DES_EDE_CBC_SHA:DES-CBC-SHA:IDEA-CBC-SHA:LOW") == [("RC4", "Medium"), ("DES-CBC3-SHA", "Medium"), ("TLS_RSA_WITH_3DES_EDE_CBC_SHA", "Medium"),
                                                                                                                                     ("DES-CBC-SHA", "Medium"), ("IDEA-CBC-SHA", "Medium"), ("LOW", "Medium")]
          and weak("eNULL:NULL-SHA256:aNULL:ADH-AES128-SHA:AECDH:EXP-RC4-MD5:EXPORT40:TLS_DH_anon_WITH_AES_128_CBC_SHA") == [(n, "High") for n in ("eNULL", "NULL-SHA256", "aNULL", "ADH-AES128-SHA", "AECDH", "EXP-RC4-MD5", "EXPORT40", "TLS_DH_anon_WITH_AES_128_CBC_SHA")]
          and weak("HIGH:MEDIUM:DEFAULT:kEECDH+AESGCM:ECDHE-ECDSA-CHACHA20-POLY1305") == [], weak("eNULL:NULL-SHA256:aNULL:ADH-AES128-SHA:AECDH:EXP-RC4-MD5:EXPORT40:TLS_DH_anon_WITH_AES_128_CBC_SHA"))
    check("6. as OpenSSL reads the list: !name removes for good wherever it stands, -name removes only what was added before it, +name only reorders, RC4+RSA is RC4; commas and spaces separate too",
          weak("RC4-SHA:HIGH:!RC4") == [] and weak("!MD5:RC4-MD5:RC4-SHA") == [("RC4-SHA", "Medium")] and weak("RC4-SHA:-RC4:DES-CBC3-SHA") == [("DES-CBC3-SHA", "Medium")] and weak("HIGH:-RC4:RC4-SHA") == [("RC4-SHA", "Medium")]
          and weak("HIGH:+RC4:+3DES:+LOW") == [] and weak("ALL:!aNULL:!EXPORT56:RC4+RSA:+HIGH:+MEDIUM:+LOW:+SSLv2:+EXP") == [("RC4+RSA", "Medium")] and weak("HIGH, RC4-SHA 3DES") == [("RC4-SHA", "Medium"), ("3DES", "Medium")])
    check("6. ALL includes the anonymous suites unless !aNULL follows (High); @SECLEVEL=0 is listed, a later level takes it back; mod_ssl's own !aNULL:!eNULL:!EXP removes those whatever the line says",
          weak("ALL") == [("ALL", "High")] and weak("ALL:!aNULL") == [] and weak("ALL:!ADH") == [] and weak("DEFAULT:@SECLEVEL=0") == [("@SECLEVEL=0", "Medium")] and weak("DEFAULT:@SECLEVEL=0:@SECLEVEL=2") == []
          and weak("ALL:aNULL:eNULL:EXP-RC4-MD5:RC4-SHA", sec_tls.HTTPD_ALWAYS) == [("RC4-SHA", "Medium")])
    r = run("c-nginx", nginx({"a.conf": site("    ssl_ciphers ALL:eNULL;")}))
    h = run("c-httpd", httpd({"a.conf": vhost("    SSLCipherSuite ALL:eNULL\n    SSLProtocol -all +TLSv1.2")}))
    check("6. the same list in nginx (High: ALL and eNULL) and in httpd (a pass: mod_ssl removes them)", [w for _n, w, _f in found(r["T2"])] == ["ssl_ciphers names ALL: no authentication (anonymous key exchange): ALL includes the anonymous suites unless !aNULL follows",
                                                                                                                 "ssl_ciphers names eNULL: no encryption"] and r["T2"]["severity"] == "High" and h["T2"]["verdict"] == "pass", (found(r["T2"]), h["T2"]))

    print("not set: the crypto policy decides")
    stock = {"ssl.conf": vhost("    SSLCipherSuite PROFILE=SYSTEM", addr="_default_:443", name="www.example.com")}
    r = run("p-policy", httpd(stock))
    check("7. httpd as RHEL ships it (no SSLProtocol, SSLCipherSuite PROFILE=SYSTEM) with a crypto policy in the report: T1 and T2 pass, and each says the policy (DEFAULT) decides and names S8",
          verdicts(r)[:2] == ["pass", "pass"] and r["T1"]["note"].endswith("the versions are not set for www.example.com (_default_:443): the system crypto policy (DEFAULT) decides (S8)")
          and r["T2"]["note"].endswith("the list is not set, or is PROFILE=SYSTEM, for www.example.com (_default_:443): OpenSSL's default applies, on RHEL the system crypto policy (DEFAULT) decides (S8)"), (r["T1"], r["T2"]))
    r = run("p-nopolicy", httpd(stock, policy=False))
    check("7. the same without a crypto policy in the report: T1 is not judged - never passed - and names the policy's files and why (mod_ssl's own default would leave TLS 1.0 and 1.1 on); T2 still passes: PROFILE=SYSTEM names no weak suite",
          r["T1"]["verdict"] == "missing" and r["T1"]["what"] == "No crypto policy in this sosreport" and r["T1"]["looked"] == sec_tls.POLICY_FILES and "the versions are not set for www.example.com (_default_:443)" in r["T1"]["reason"]
          and "all -SSLv3" in r["T1"]["reason"] and r["T2"]["verdict"] == "pass" and "(S8)" in r["T2"]["note"], r["T1"])
    r = run("p-nopolicy-bad", httpd(dict(stock, **{"old.conf": vhost("    SSLProtocol all", name="old.example.com")}), policy=False))
    check("7. ... but a virtual host that does name old versions is a violation all the same", r["T1"]["verdict"] == "violation" and [n for n, _w, _f in found(r["T1"])] == ["old.example.com (*:443)"], r["T1"])
    plain = {"a.conf": site("    ssl_certificate /etc/pki/nginx/server.crt;")}
    old = run("p-nginx-old", nginx(plain, policy=False, extra={"sos_commands/nginx/nginx_-V": "nginx version: nginx/1.20.1\n"}))
    new = run("p-nginx-new", nginx(plain, policy=False, extra={"sos_commands/nginx/nginx_-V": "nginx version: nginx/1.28.0\n"}))
    pkg = run("p-nginx-pkg", nginx(plain, policy=False, extra={"installed-rpms": RPMS + "nginx-core-1.27.3-1.fc42.x86_64    Thu 01 Oct 2026\n"}))
    pol = run("p-nginx-pol", nginx(plain, extra={"sos_commands/nginx/nginx_-V": "nginx version: nginx/1.20.1\n"}))
    check("7. nginx without ssl_protocols: with a crypto policy a pass that names it; without one an nginx before 1.27.3 (its default list has TLS 1.0 and 1.1) is not judged, 1.27.3 and later (by `nginx -V` or the package list) passes on its own default; "
          "ssl_ciphers that is not set is nginx's default, a pass",
          old["T1"]["verdict"] == "missing" and "nginx before 1.27.3" in old["T1"]["reason"] and new["T1"]["verdict"] == "pass" and new["T1"]["note"].endswith("the versions are not set for api.example.net (443): the default of the server")
          and pkg["T1"]["verdict"] == "pass" and pol["T1"]["verdict"] == "pass" and "(DEFAULT) decides (S8)" in pol["T1"]["note"] and old["T2"]["verdict"] == "pass", (old["T1"], new["T1"], pkg["T1"], pol["T1"]))

    print("private keys")
    keys = nginx({"a.conf": site("    ssl_certificate /etc/nginx/ssl/a.crt;\n    ssl_certificate_key /etc/nginx/ssl/a.key;\n    ssl_protocols TLSv1.2 TLSv1.3;\n    include /etc/nginx/ssl/*.key;\n    include /etc/nginx/conf.d/looks-like.inc;"),
                  "looks-like.inc": f"{DASHES}BEGIN CERTIFICATE{DASHES}\nssl_protocols SSLv3;\n"},
                 extra={"etc/nginx/ssl/a.key": pem(), "etc/nginx/ssl/b.key": pem("EC "), "etc/nginx/ssl/locked.pem": pem("ENCRYPTED "), "etc/nginx/ssl/old-locked.key": pem("RSA-OLD ").replace("RSA-OLD ", "RSA "),
                        "etc/nginx/ssl/a.crt": f"{DASHES}BEGIN CERTIFICATE{DASHES}\nmade-up\n{DASHES}END CERTIFICATE{DASHES}\n", "etc/nginx/ssl/bundle.pem": f"{DASHES}BEGIN CERTIFICATE{DASHES}\nmade-up\n{DASHES}END CERTIFICATE{DASHES}\n" + pem("RSA "),
                        "etc/nginx/ssl/public.pem": f"{DASHES}BEGIN PUBLIC KEY{DASHES}\nmade-up\n"})
    r = run("k-nginx", keys)
    check("8. no check looks for a private key: the keys under etc/nginx - plain, EC, RSA behind a certificate, protected by a passphrase - are in no result, by content or by name; the page has T1-T3 only",
          sorted(r) == IDS and KEY_BODY not in json.dumps(r) and "BEGIN" not in json.dumps(r) and not any(n in json.dumps(r) for n in ("a.key", "b.key", "bundle.pem", "locked.pem", "old-locked.key", "public.pem"))
          and not hasattr(sec_tls, "private_keys") and not hasattr(sec_tls, "RE_PRIVATE_KEY"), sorted(r))
    check("8. the guard stays: a file named like a key and one that begins like a certificate are never read as configuration, whatever includes them (the SSLv3 line inside is not seen)",
          r["T1"]["verdict"] == "pass" and sec_tls.files_of(sc.Report(os.path.join(WORK, "k-nginx")), "etc/nginx/ssl/*") == [] and sec_tls.config_text(sc.Report(os.path.join(WORK, "k-nginx")), "etc/nginx/conf.d/looks-like.inc") == ""
          and all(sec_tls._key_name(n) for n in ("etc/nginx/ssl/a.key", "x.PEM", "a.crt", "store.p12", "host.keytab")) and not sec_tls._key_name("etc/nginx/conf.d/a.conf"), r["T1"])
    reads = []
    real_text, real_lines = sc.Report.text, sc.Report.lines
    sc.Report.text = lambda self, rel, *a, **k: (reads.append(rel), real_text(self, rel, *a, **k))[1]
    sc.Report.lines = lambda self, rel, *a, **k: (reads.append(rel), real_lines(self, rel, *a, **k))[1]
    try:
        sec_tls.evaluate(os.path.join(WORK, "k-nginx"))
    finally:
        sc.Report.text, sc.Report.lines = real_text, real_lines
    check("8. ... and none of the files under etc/nginx/ssl is opened at all", reads and not any(rel.startswith("etc/nginx/ssl/") for rel in reads), reads)
    r = run("k-dump-only", dict(POLICY, **{"sos_commands/nginx/nginx_-T": dump}))
    check("8. a report with `nginx -T` but none of the directories: the checks are judged from the dump", verdicts(r)[:2] == ["pass", "violation"], verdicts(r))

    print("missing data")
    r = run("m-empty")
    check("9. a report that holds nothing: T1-T3 are not judged - none passes - and each names the files looked for and that it cannot be told whether a server is installed",
          verdicts(r) == ["missing"] * 3 and all(x["what"] == "No web server configuration in this sosreport" and x["looked"] == sec_tls.LOOKED_ALL and "without a package list" in x["reason"] for x in r.values()), r["T1"])
    r = run("m-none", {"installed-rpms": RPMS})
    check("9. a package list without httpd, nginx and haproxy: the three do not apply, and say which list said so (httpd-tools and nginx-filesystem are not servers)",
          verdicts(r) == ["na"] * 3 and r["T1"]["note"] == "no web server or proxy is installed: no httpd, nginx or haproxy package in installed-rpms"
          and verdicts(run("m-tools", {"installed-rpms": RPMS + "httpd-tools-2.4.57-11.el9.x86_64  Thu\nnginx-filesystem-1.20.1-20.el9.noarch  Thu\n"})) == ["na"] * 3, r["T1"])
    r = run("m-installed", {"installed-rpms": RPMS + "httpd-2.4.57-11.el9_4.1.x86_64    Thu 01 Oct 2026\nnginx-1.20.1-20.el9.x86_64    Thu 01 Oct 2026\n"})
    check("9. httpd and nginx installed, their configuration not in the report: not judged, with the files looked for and the plugins sos ran without - never a pass, never 'not applicable'",
          verdicts(r) == ["missing"] * 3 and r["T1"]["what"] == "No httpd, nginx configuration in this sosreport" and r["T1"]["looked"] == sec_tls.LOOKED["httpd"] + sec_tls.LOOKED["nginx"]
          and r["T1"]["reason"] == "httpd, nginx are installed (installed-rpms), but sos ran without the apache, nginx plugins" and r["T3"]["what"] == "No httpd, nginx configuration in this sosreport", r["T1"])
    r = run("m-dpkg", {"sos_commands/dpkg/dpkg_-l": "ii  apache2        2.4.58-1ubuntu8  amd64  Apache HTTP Server\nii  bash  5.2-1  amd64  shell\n"})
    check("9. a Debian package list: apache2 is httpd", verdicts(r) == ["missing"] * 3 and r["T1"]["what"] == "No httpd configuration in this sosreport", r["T1"])
    r = run("m-partial", nginx({"a.conf": site("    ssl_protocols TLSv1.2 TLSv1.3;")}, extra={"installed-rpms": RPMS + "nginx-1.20.1-20.el9.x86_64  Thu\nhttpd-2.4.57-11.el9_4.1.x86_64  Thu\n"}))
    check("9. nginx read and clean, httpd installed but not collected: T1-T3 are not judged (what was read shows nothing wrong - but that is not all there is)",
          verdicts(r) == ["missing", "missing", "missing"] and r["T1"]["what"] == "No httpd configuration in this sosreport" and "what was read of nginx shows nothing wrong" in r["T1"]["reason"], r["T1"])
    r = run("m-partial-bad", nginx({"a.conf": site("    ssl_protocols TLSv1 TLSv1.2;")}, extra={"installed-rpms": RPMS + "nginx-1.20.1-20.el9.x86_64  Thu\nhttpd-2.4.57-11.el9_4.1.x86_64  Thu\n"}))
    check("9. ... and a violation in what was read stays a violation", r["T1"]["verdict"] == "violation" and r["T2"]["verdict"] == "missing", verdicts(r))
    r = run("m-notls", httpd({"welcome.conf": "<VirtualHost *:80>\n    ServerName www.example.com\n</VirtualHost>\n"}))
    check("9. httpd without any TLS virtual host: T1-T3 do not apply (said with the file read)",
          verdicts(r) == ["na", "na", "na"] and r["T1"]["note"].startswith("no TLS server is configured: httpd has no virtual host with SSLEngine on") and "etc/httpd/conf/httpd.conf" in r["T1"]["note"], r["T1"])
    r = run("m-main", httpd({}, main="SSLEngine on\nServerName main.example.com\nSSLProtocol all"))
    check("9. SSLEngine on in the main server, no virtual host: the main server is the TLS server", found(r["T1"]) == [("main.example.com", "SSLProtocol all: TLS 1.0 and TLS 1.1 are enabled", "etc/httpd/conf/httpd.conf")], found(r["T1"]))

    print("the pages")
    c = client()
    sc._SCANS.clear()
    code, body = post(c, "/load_tab", planted, "security", "sec_tls")
    html = body.get("html", "")
    check("10. the planted page renders (200) on the shared kinds page: a row per check, its reference and the names found; no log was read for it",
          code == 200 and all(f'"{cid}"' in html for cid in IDS) and 'id="kindListPanel"' in html and "SP 800-52r2 3.1 · RFC 8996" in html and "Web server accepts SSL 3.0, TLS 1.0 or TLS 1.1" in html and not sc._SCANS, code)
    page = sec_tls.parse(planted)
    fi = sec_tls.findings(planted)
    check("10. its Findings: a line per violated check, linked to the page searched for it, with the severity, the source, the reference and the names; then what a sosreport cannot show",
          [f["title"] for f in fi[:3]] == ["T1 Web server accepts SSL 3.0, TLS 1.0 or TLS 1.1: 2 found", "T2 Web server offers weak cipher suites: 2 found",
                                           "T3 httpd turns TLS compression or insecure renegotiation on: 2 found"]
          and fi[0]["detail"] == f"Medium, Jacarium (SP 800-52r2 3.1 · RFC 8996): {VH}, {NG}" and fi[0]["link"] == {"tab": "security", "sub_tab": "sec_tls", "query": "T1"} and fi[0]["severity"] == "warn" and len(fi) == 4 and fi[-1]["title"] == sc.LIMITS[0],
          [(f["title"], f.get("detail")) for f in fi])
    t1 = page[""]["T1"]
    check("10. T1's detail: the verdict, the references whole, what it looks at, the note with S8, the remediation, the table of what was found with the file - and a button to the crypto policy check (S8)",
          t1["_state"] == {"kind": "warn", "text": "Violation", "why": t1["_state"]["why"]} and "Based on NIST SP 800-52 Rev. 2 3.1 (Protocol Version Support); RFC 8996 (Deprecating TLS 1.0 and TLS 1.1)." in t1["_state"]["why"]
          and t1["_detail"]["tables"][0]["rows"][0] == ["httpd virtual host", VH, "SSLProtocol all -SSLv3: TLS 1.0 and TLS 1.1 are enabled", f"etc/httpd/conf.d/{mock_sos_security.TLS_HTTPD_VHOST}.conf"]
          and t1["_detail"]["actions"] == [{"label": "Open the crypto policy check", "tab": "security", "sub_tab": "sec_ssh", "query": "S8", "title": "Security > SSH & Authentication, searched for S8"}]
          and page[""]["T3"]["_detail"]["actions"] == [] and t1["spec"]["source"] == "Jacarium", (t1["_state"], t1["_detail"]["tables"], t1["_detail"]["actions"]))
    allp = sec_checks.parse(planted)[""]
    check("10. Security Checks lists T1-T3 with the page that shows them: a button to Web Server TLS first, then the page's own",
          all(allp[cid]["_row"]["area"] == "Web Server TLS" for cid in IDS) and [a["label"] for a in allp["T1"]["_detail"]["actions"]] == ["Open Web Server TLS", "Open the crypto policy check"]
          and allp["T1"]["_detail"]["actions"][0] == {"label": "Open Web Server TLS", "tab": "security", "sub_tab": "sec_tls", "query": "T1", "title": "Security > Web Server TLS, searched for T1"}, allp["T1"]["_detail"]["actions"])
    g = security.parse(planted)
    area = next(x for x in g["areas"] if x["sub_tab"] == "sec_tls")
    check("10. the group page: a card for Web Server TLS (3 of 3 violated, WARN: all Medium) and its Findings named after the page",
          area["sub_tab"] == "sec_tls" and area["label"] == "Web Server TLS" and area["counts"]["violation"] == 3 and area["counts"]["total"] == 3 and area["badge"] == "warn"
          and any(f["title"].startswith("Web Server TLS: T1 ") and f["link"]["sub_tab"] == "sec_tls" for f in g["findings"]), area)
    gq = next(x for x in security.parse(quiet)["areas"] if x["sub_tab"] == "sec_tls")
    code, body = post(c, "/load_tab", quiet, "security", "sec_tls")
    check("10. the quiet page: three passes, GOOD on the group page, the note with the crypto policy on the page", gq["badge"] == "good" and gq["counts"]["pass"] == 3 and code == 200 and "ui-badge-bad" not in body["html"] and "ui-badge-warn" not in body["html"], gq)
    empty = fresh("empty")
    code, body = post(c, "/load_tab", empty, "security", "sec_tls")
    fe = sec_tls.findings(empty)
    check("10. the page over a report that holds nothing: said once that none of the 3 checks was judged, with every file looked for; no row, no GOOD",
          code == 200 and [f["title"] for f in fe] == ["Nothing the 3 security checks read is in this sosreport: none judged", sc.LIMITS[0]] and "" not in sec_tls.parse(empty) and "etc/nginx/nginx.conf" in json.dumps(fe)
          and not any(f["severity"] == "good" for f in fe), [f["title"] for f in fe])
    ai = [post(c, "/get_tab_data", planted, "security", key) for key in ("sec_tls", "sec_checks")] + [post(c, "/get_tab_data", planted, "security")]
    everything = json.dumps([P, page[""], fi, html, [b for _c, b in ai]])
    check("10. no secret: the planted password-looking value and a PEM header are in no result, page, Findings line or /get_tab_data answer",
          all(code == 200 for code, _b in ai) and mock_sos_security.PLANTED_SECRET not in everything and "not-key-material" not in everything and "BEGIN PRIVATE" not in everything, [code for code, _b in ai])
finally:
    shutil.rmtree(WORK, ignore_errors=True)

failed = [label for label, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
