"""The build scripts install nothing "at whatever is newest": guards for OpenSSF Scorecard's Pinned-Dependencies
check (code scanning alert on rebuild.sh), read from the files - nothing is installed, no network.

1. backend/requirements-pip.txt and backend/requirements-build.txt (scripts/lock-build-requirements.py writes
   them): every requirement is one exact version with sha256 digests; together with `packaging` from
   backend/requirements.lock they are the whole set PyInstaller needs, as --no-deps asks.
2. rebuild.sh and backend/build_backend.sh: pip itself and PyInstaller come from those files with
   --require-hashes --no-deps --only-binary=:all:, the PyInstaller install under the release cooldown; no
   `pip install --upgrade`, no package named on a command line.
3. rebuild.sh, run.sh and jacarium-central/run.sh install the npm packages with `npm ci` (package-lock.json as
   it is), never `npm install`.
4. Every shell script and the Containerfile of the repository: an install that is not pinned by hash is one of
   the known ones listed here with its reason, so a new one does not slip in.

Run: python3 tests/build_requirements_pinned.test.py
"""
import os
import re
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
results = []


def check(label, ok, detail=""):
    results.append(ok)
    print(("PASS" if ok else "FAIL") + ": " + label + ("" if ok else f" | {detail}"))


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
        return fh.read()


def requirements(text):
    """[(name, version or None, marker, [hashes])] of a requirements file, continuation lines joined."""
    out = []
    logical = re.sub(r"\\\n", " ", text)
    for line in logical.splitlines():
        line = re.sub(r"(^|\s)#.*$", "", line).strip()
        if not line:
            continue
        hashes = re.findall(r"--hash=(\S+)", line)
        spec = re.sub(r"--hash=\S+", "", line).strip()
        spec, _, marker = [p.strip() for p in spec.partition(";")]
        m = re.match(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s=<>!~*]+)$", spec)
        out.append((m.group(1).lower() if m else spec, m.group(2) if m else None, marker, hashes))
    return out


def commands(text):
    """The script's lines that run something: comments dropped, the text of messages (echo, log_*, die) too."""
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("#"):
            continue
        line = re.sub(r'\b(echo|die|log_\w+)\s+("[^"]*"|\'[^\']*\')', r"\1", line)
        out.append((n, line.strip()))
    return out


PIP_INSTALL = re.compile(r"\bpip3?\"?\s+install\b")
NPM_INSTALL = re.compile(r"\bnpm\s+(install|i|add|update|install-test)\b")
HASHED = "--require-hashes --no-deps --only-binary=:all:"

# 1. the two files
SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")
expected = {
    "backend/requirements-pip.txt": {"pip": ""},
    "backend/requirements-build.txt": {"altgraph": "", "macholib": "sys_platform == 'darwin'", "pefile": "sys_platform == 'win32'",
                                       "pyinstaller": "", "pyinstaller-hooks-contrib": "", "pywin32-ctypes": "sys_platform == 'win32'",
                                       "setuptools": ""},
}
for rel, want in expected.items():
    reqs = requirements(read(rel))
    bad = [r[0] for r in reqs if r[1] is None or not r[3] or not all(SHA256.match(h) for h in r[3])]
    check(f"{rel}: every requirement is name==version with sha256 digests", bool(reqs) and not bad, str(bad))
    check(f"{rel}: exactly {', '.join(sorted(want))}, the platform-only ones behind their marker",
          {r[0]: r[2] for r in reqs} == want and len(reqs) == len(want), str([(r[0], r[2]) for r in reqs]))
    check(f"{rel}: written by scripts/lock-build-requirements.py, which names it", "scripts/lock-build-requirements.py" in read(rel)
          and f"'{rel}'" in read("scripts/lock-build-requirements.py"))
build = {r[0]: r[1] for r in requirements(read("backend/requirements-build.txt"))}
lock = {r[0]: r[1] for r in requirements(read("backend/requirements.lock"))}
check("packaging, the one thing PyInstaller needs that requirements-build.txt leaves out, is pinned by requirements.lock",
      "packaging" in lock and "packaging" not in build, lock.get("packaging", "not in the lock"))
check("nothing in the two files is also pinned by requirements.lock (one place per version)",
      not (set(build) | {"pip"}) & set(lock), str(sorted((set(build) | {"pip"}) & set(lock))))

# 2. pip in the two build scripts
for rel, var, cooldown in (("rebuild.sh", '"$python_bin"', '"$cooldown"'), ("backend/build_backend.sh", '"$PYTHON_BIN"', '"$PIP_COOLDOWN"')):
    text = read(rel)
    installs = [(n, c) for n, c in commands(text) if PIP_INSTALL.search(c) and "--help" not in c]
    pip_own = [c for _, c in installs if "-r requirements-pip.txt" in c]
    check(f"{rel}: pip itself comes from requirements-pip.txt by hash, with the cooldown when the bootstrapped pip knows it and without otherwise",
          len(pip_own) == 2 and all(HASHED in c for c in pip_own) and sum(cooldown in c for c in pip_own) == 1, str(pip_own))
    tools = [c for _, c in installs if "-r requirements-build.txt" in c]
    check(f"{rel}: PyInstaller comes from requirements-build.txt by hash, under the cooldown",
          len(tools) == 1 and HASHED in tools[0] and cooldown in tools[0], str(tools))
    order = [text.find("-r requirements-pip.txt"), text.find(f"{cooldown} -r requirements.txt -c requirements.lock"), text.find("-r requirements-build.txt"), text.find("-m PyInstaller flask-backend.spec")]
    check(f"{rel}: pip first, then the lock, then PyInstaller's set, then the build", -1 not in order and order == sorted(order), str(order))
    loose = [f"{n}: {c}" for n, c in installs if "--require-hashes" not in c and not re.search(r"-r (requirements|cooldown-exceptions)\.txt .*-c requirements\.lock", c)]
    check(f"{rel}: every other pip install is the lock's (-r ... -c requirements.lock)", not loose, " | ".join(loose))
    named = [f"{n}: {c}" for n, c in installs if "--upgrade" in c or re.search(r"\s(pip|pyinstaller|setuptools|wheel)\s*$", c, re.I)]
    check(f"{rel}: no pip install --upgrade, no package named on the command line", not named, " | ".join(named))
    check(f"{rel}: every pip install runs the venv's own pip ({var} -m pip)", all(f"{var} -m pip install" in c for _, c in installs), str(installs))

# 3. npm in rebuild.sh and the two run.sh
for rel in ("rebuild.sh", "run.sh", "jacarium-central/run.sh"):
    cmds = commands(read(rel))
    loose = [f"{n}: {c}" for n, c in cmds if NPM_INSTALL.search(c)]
    check(f"{rel}: no npm install (or i / add / update)", not loose, " | ".join(loose))
    check(f"{rel}: the npm packages come with npm ci", any(re.search(r"(^|[;{&]\s*)npm ci(\s*;|\s*$)", c) for _, c in cmds))

# 4. the rest of the repository: what is not pinned by hash is known, with its reason
KNOWN = {
    # the backend's own packages: one exact version each from requirements.lock, which carries no digests (yet)
    "start-backend.sh": ["pip install -q -r requirements.txt -c requirements.lock"],
    "rebuild.sh": ["pip install -q --disable-pip-version-check --no-deps -r cooldown-exceptions.txt -c requirements.lock",
                   'pip install -q --disable-pip-version-check "$cooldown" -r requirements.txt -c requirements.lock'],
    "backend/build_backend.sh": ['pip install -q --disable-pip-version-check "$PIP_COOLDOWN" -r requirements.txt -c requirements.lock'],
    "deploy/Containerfile": ["pip\" install --no-cache-dir --no-compile 'pip==26.3.1'",
                             "pip install --no-cache-dir --no-compile -r /app/backend/requirements.txt -c /app/backend/requirements.lock"],
    # the maintainer's lock tool, only without a uv on the PATH: uv into a temporary venv, under the cooldown
    "backend/lock-requirements.sh": ['pip install -q --disable-pip-version-check --uploaded-prior-to=P7D uv',
                                     "pip install -q --disable-pip-version-check uv"],
    # the test-only packages, deliberately in no package.json (tests/run-all.sh says why); playwright-core at the lock's version
    "tests/run-all.sh": ['npm install --no-save jsdom fake-indexeddb "$PW_SPEC"'],
}
tracked = subprocess.run(["git", "-C", ROOT, "ls-files", "*.sh", "*Containerfile*", "*Dockerfile*"], capture_output=True, text=True).stdout.split()
found = {}
for rel in tracked:
    for n, c in commands(read(rel)):
        if "--require-hashes" in c or "--help" in c:
            continue
        for rx in (PIP_INSTALL, NPM_INSTALL):
            m = rx.search(c)
            if m:
                found.setdefault(rel, []).append((n, c[m.start():]))
check("the shell scripts and the Containerfile are tracked and were read", len(tracked) >= 10 and "rebuild.sh" in tracked and "deploy/Containerfile" in tracked, str(len(tracked)))
new = [f"{rel}:{n}: {c}" for rel, hits in found.items() for n, c in hits if not any(c.startswith(k) for k in KNOWN.get(rel, []))]
check("no install without hashes besides the known ones (pin it, or list it here with its reason)", not new, " | ".join(new))
gone = [f"{rel}: {k}" for rel, ks in KNOWN.items() for k in ks if not any(c.startswith(k) for _, c in found.get(rel, []))]
check("every known one is still there (drop it from the list once it is pinned)", not gone, " | ".join(gone))

failed = results.count(False)
print(f"\n{len(results) - failed} passed, {failed} failed")
sys.exit(1 if failed else 0)
