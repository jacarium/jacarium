"""scripts/verify-go-module.sh against a fake checksum database and module proxy served locally (no network).

Checks: a version the database knows, 3 days old, passes and the report carries the record id, both hashes, the
time, the age and the origin; the module path is escaped the way the proxy wants (an upper-case letter becomes
"!" + the letter); --expect-sum / --expect-mod and --go-sum compare the hashes (a mismatch is a red flag, a
missing go.sum line too); a version the database does not know and one younger than 2 days are red flags; the answer is read from the HTTP
status, so a 410 or a 403 with a body is a red flag, also with a curl whose exit status is 0 after a failure;
--help exits 0; a version that is not a tag exits 2.
Run: backend/venv/bin/python tests/verify_go_module.test.py
"""
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SCRIPT = os.path.join(REPO, "scripts", "verify-go-module.sh")
NOW = "2026-10-31T12:00:00Z"
results = []


def check(label, ok, detail=""):
    results.append(ok)
    print(("PASS" if ok else "FAIL") + ": " + label + ("" if ok else f" | {str(detail)[:600]}"))


SUM = "h1:18ELalfM5+XNRwzM2nYqXsZQ9ByS1uhj2O/U7+5jqRY="
MOD = "h1:WgDCOTH8iwtB66T4/GfI94AHo/hhdb7Hah9NDseQfiI="
routes = {
    "/lookup/example.com/!some!org/lib@v1.2.3": f"123456\nexample.com/SomeOrg/lib v1.2.3 {SUM}\nexample.com/SomeOrg/lib v1.2.3/go.mod {MOD}\n\ngo.sum database tree\n123457\nabc=\n",
    "/example.com/!some!org/lib/@v/v1.2.3.info": json.dumps({"Version": "v1.2.3", "Time": "2026-10-28T12:00:00Z", "Origin": {"VCS": "git", "URL": "https://example.com/SomeOrg/lib", "Ref": "refs/tags/v1.2.3", "Hash": "abc123"}}),
    "/lookup/example.com/!some!org/lib@v1.2.4": f"123460\nexample.com/SomeOrg/lib v1.2.4 {SUM}\nexample.com/SomeOrg/lib v1.2.4/go.mod {MOD}\n",
    "/example.com/!some!org/lib/@v/v1.2.4.info": json.dumps({"Version": "v1.2.4", "Time": "2026-10-30T06:00:00Z"}),
}
# answers that are not a 200: the status, and a body that must never be read as a record
errors = {
    "/lookup/example.com/!some!org/lib@v1.2.5": (410, "not found: example.com/SomeOrg/lib@v1.2.5: invalid version: unknown revision v1.2.5\n"),
    "/lookup/example.com/!some!org/lib@v1.2.6": (403, f"999999\nexample.com/SomeOrg/lib v1.2.6 {SUM}\nexample.com/SomeOrg/lib v1.2.6/go.mod {MOD}\n"),
}
routes["/example.com/!some!org/lib/@v/v1.2.5.info"] = json.dumps({"Version": "v1.2.5", "Time": "2026-10-28T12:00:00Z"})
routes["/example.com/!some!org/lib/@v/v1.2.6.info"] = json.dumps({"Version": "v1.2.6", "Time": "2026-10-28T12:00:00Z"})
seen = []


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        seen.append(self.path)
        if self.path in routes:
            body = routes[self.path].encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path in errors:
            status, text = errors[self.path]
            body = text.encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

    def log_message(self, *a):
        pass


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_address[1]}"


def run(*args, env=None):
    r = subprocess.run(["bash", SCRIPT, *args, "--sumdb-url", BASE, "--proxy-url", BASE, "--now", NOW], capture_output=True, text=True, timeout=60,
                       env=None if env is None else {**os.environ, **env})
    return r.returncode, r.stdout + r.stderr


code, out = run("example.com/SomeOrg/lib", "v1.2.3")
check("a known version, 3 days old, passes with no red flag", code == 0 and "no red flag" in out, out)
check("the report carries the record id, both hashes, the time, the age and the origin",
      "checksum database record 123456" in out and f"example.com/SomeOrg/lib v1.2.3 {SUM}" in out and f"v1.2.3/go.mod {MOD}" in out
      and "time 2026-10-28T12:00:00Z age 3.0" in out and "origin git https://example.com/SomeOrg/lib ref refs/tags/v1.2.3 hash abc123" in out, out)
check("the module path is escaped for the proxy (upper-case letters as !letter)", "/lookup/example.com/!some!org/lib@v1.2.3" in seen and "/example.com/!some!org/lib/@v/v1.2.3.info" in seen, seen)

code, out = run("example.com/SomeOrg/lib", "v1.2.3", "--expect-sum", SUM, "--expect-mod", MOD)
check("--expect-sum / --expect-mod equal to the database pass", code == 0, out)
code, out = run("example.com/SomeOrg/lib", "v1.2.3", "--expect-sum", "h1:other=")
check("a module hash that differs from --expect-sum is a red flag", code == 1 and f"RED FLAG: module hash {SUM} differs from the expected h1:other=" in out, out)
code, out = run("example.com/SomeOrg/lib", "v1.2.3", "--expect-mod", "h1:other=")
check("a go.mod hash that differs from --expect-mod is a red flag", code == 1 and "RED FLAG: go.mod hash" in out, out)

with tempfile.TemporaryDirectory() as d:
    gosum = os.path.join(d, "go.sum")
    with open(gosum, "w") as fh:
        fh.write(f"example.com/SomeOrg/lib v1.2.3 {SUM}\nexample.com/SomeOrg/lib v1.2.3/go.mod {MOD}\nother.example/x v0.1.0 h1:x=\n")
    code, out = run("example.com/SomeOrg/lib", "v1.2.3", "--go-sum", gosum)
    check("--go-sum with matching lines passes and says so", code == 0 and "present and equal" in out, out)
    with open(gosum, "w") as fh:
        fh.write(f"example.com/SomeOrg/lib v1.2.3 h1:tampered=\nexample.com/SomeOrg/lib v1.2.3/go.mod {MOD}\n")
    code, out = run("example.com/SomeOrg/lib", "v1.2.3", "--go-sum", gosum)
    check("a go.sum line that differs from the database is a red flag", code == 1 and "records module hash h1:tampered=, the database" in out, out)
    with open(gosum, "w") as fh:
        fh.write("other.example/x v0.1.0 h1:x=\n")
    code, out = run("example.com/SomeOrg/lib", "v1.2.3", "--go-sum", gosum)
    check("a go.sum without the module's line is a red flag", code == 1 and "has no line for example.com/SomeOrg/lib v1.2.3" in out, out)

code, out = run("example.com/SomeOrg/lib", "v1.2.4")
check("a version 1.25 days old is a red flag (the lane's 2 days)", code == 1 and "RED FLAG: 1.2 days old, younger than the lane's 2 days" in out, out)
code, out = run("example.com/SomeOrg/lib", "v9.9.9")
check("a version the checksum database does not know is a red flag, and so is a missing proxy record", code == 1 and "RED FLAG: not in the checksum database" in out and "RED FLAG: the module proxy has no record of v9.9.9" in out, out)

check("the red flag names the HTTP status the server answered with", "v9.9.9: HTTP 404)" in out and "v9.9.9.info: HTTP 404)" in out, out)
code, out = run("example.com/SomeOrg/lib", "v1.2.5")
check("a 410 Gone from the checksum database is a red flag even though the proxy has the version",
      code == 1 and "RED FLAG: not in the checksum database" in out and "HTTP 410" in out and "the module proxy has no record" not in out, out)
code, out = run("example.com/SomeOrg/lib", "v1.2.6")
check("an error page with a body (403) is not read as a record", code == 1 and "HTTP 403" in out and "checksum database record" not in out, out)

# a curl whose exit status is 0 whatever happened (macOS's curl 8.14.1 does that after a failed request when
# --retry is given): the script must read the HTTP status, not the exit status
with tempfile.TemporaryDirectory() as d:
    real = shutil.which("curl")
    shim = os.path.join(d, "curl")
    with open(shim, "w") as fh:
        fh.write(f'#!/bin/bash\n"{real}" "$@"\nexit 0\n')
    os.chmod(shim, 0o755)
    env = {"PATH": d + os.pathsep + os.environ.get("PATH", "")}
    code, out = run("example.com/SomeOrg/lib", "v9.9.9", env=env)
    check("with a curl that always exits 0, an unknown version is still two red flags",
          code == 1 and "RED FLAG: not in the checksum database" in out and "RED FLAG: the module proxy has no record of v9.9.9" in out, out)
    code, out = run("example.com/SomeOrg/lib", "v1.2.3", env=env)
    check("with a curl that always exits 0, a known version still passes", code == 0 and "no red flag" in out, out)
    with open(shim, "w") as fh:
        fh.write("#!/bin/bash\necho 'curl: (7) Failed to connect' >&2\nexit 0\n")
    code, out = run("example.com/SomeOrg/lib", "v1.2.3", env=env)
    check("a curl that reaches no server and still exits 0 is two red flags, with curl's own message",
          code == 1 and "RED FLAG: not in the checksum database" in out and "Failed to connect" in out and "RED FLAG: the module proxy has no record" in out, out)

r = subprocess.run(["bash", SCRIPT, "--help"], capture_output=True, text=True)
check("--help exits 0 with the usage", r.returncode == 0 and "scripts/verify-go-module.sh golang.org/x/net" in r.stdout, r.stdout)
code, out = run("example.com/SomeOrg/lib", "latest")
check("a version that is not a tag exits 2", code == 2 and "must be a tagged version" in out, out)
code, out = run("example.com/SomeOrg/lib")
check("a missing version exits 2", code == 2, out)
srv.shutdown()

failed = results.count(False)
print(f"\n{len(results) - failed} passed, {failed} failed")
sys.exit(1 if failed else 0)
