#!/usr/bin/env python3
"""Write backend/requirements-pip.txt and backend/requirements-build.txt: the build tools of the backend venv
(pip itself; PyInstaller and what it needs), each at one exact version with the sha256 of every file PyPI
publishes for that version, for

    pip install --require-hashes --no-deps --only-binary=:all: -r requirements-pip.txt
    pip install --require-hashes --no-deps --only-binary=:all: -r requirements-build.txt

in rebuild.sh and backend/build_backend.sh. They are not part of backend/requirements.lock: the lock is what the
backend runs with (the container installs it too), these only build the desktop installers.

Reads PyPI's JSON API only (https://pypi.org/pypi/<name>/<version>/json); downloads no package and runs no
package code. Nothing is resolved: every version stays what the two files already hold unless --set moves it,
and the run fails when a version is yanked, younger than --min-age days (the project's dependency cooldown),
does not run on Python 3.14, or needs something that neither the two files nor backend/requirements.lock pin
at a fitting version (the files are installed with --no-deps, after or before the lock).

Needs python3 with pip (for pip's own copy of `packaging`); nothing is installed.

Run: python3 scripts/lock-build-requirements.py [--set pyinstaller==6.22.3 ...] [--min-age 7] [--check]
     --check writes nothing and fails when the files differ from what PyPI publishes for their pins.
"""
import argparse
import datetime
import json
import os
import re
import sys
import urllib.request

from pip._vendor.packaging.requirements import Requirement
from pip._vendor.packaging.utils import canonicalize_name
from pip._vendor.packaging.version import Version

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PYTHON = '3.14'
# file -> [(package, environment marker or None)]; a new build tool is added here, with --set for its version
FILES = {
    'backend/requirements-pip.txt': [('pip', None)],
    'backend/requirements-build.txt': [
        ('altgraph', None),
        ('macholib', "sys_platform == 'darwin'"),
        ('pefile', "sys_platform == 'win32'"),
        ('pyinstaller', None),
        ('pyinstaller-hooks-contrib', None),
        ('pywin32-ctypes', "sys_platform == 'win32'"),
        ('setuptools', None),
    ],
}
HEADERS = {
    'backend/requirements-pip.txt': [
        "# The pip of the backend venv: one exact version, with the sha256 of every file PyPI publishes for it.",
        "# rebuild.sh and backend/build_backend.sh bring the venv's bootstrapped pip to this version first, with",
        "#   pip install --require-hashes --no-deps --only-binary=:all: -r requirements-pip.txt",
    ],
    'backend/requirements-build.txt': [
        "# PyInstaller and what it needs, for the frozen backend of the desktop installers: one exact version each,",
        "# with the sha256 of every file PyPI publishes for that version. rebuild.sh and backend/build_backend.sh",
        "# install it after requirements.txt, with",
        "#   pip install --require-hashes --no-deps --only-binary=:all: -r requirements-build.txt",
        "# --no-deps: this file is the whole set, except `packaging`, which backend/requirements.lock pins.",
    ],
}
PIN = re.compile(r'^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s;\\]+)')


def pypi(name, version):
    req = urllib.request.Request('https://pypi.org/pypi/%s/%s/json' % (name, version), headers={'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def pins(path):
    """{canonical name: version} of a requirements file's `name==version` lines ({} when it is missing)."""
    found = {}
    if os.path.exists(path):
        for line in open(path, encoding='utf-8'):
            m = PIN.match(line)
            if m:
                found[canonicalize_name(m.group(1))] = m.group(2)
    return found


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--set', action='append', default=[], metavar='NAME==VERSION', help='move one package (repeatable)')
    ap.add_argument('--min-age', type=int, default=7, help='days a release must have been published')
    ap.add_argument('--check', action='store_true', help='write nothing; fail when the files are not what this would write')
    args = ap.parse_args()

    known = {canonicalize_name(n) for entries in FILES.values() for n, _ in entries}
    versions = {}
    for rel in FILES:
        versions.update(pins(os.path.join(REPO, rel)))
    for spec in args.set:
        m = PIN.match(spec)
        if not m or canonicalize_name(m.group(1)) not in known:
            sys.exit('--set takes NAME==VERSION for one of: %s (got %r)' % (', '.join(sorted(known)), spec))
        versions[canonicalize_name(m.group(1))] = m.group(2)
    missing = sorted(known - set(versions))
    if missing:
        sys.exit('no version for %s: give --set NAME==VERSION' % ', '.join(missing))

    now = datetime.datetime.now(datetime.timezone.utc)
    cutoff = (now - datetime.timedelta(days=args.min_age)).isoformat()
    lock = pins(os.path.join(REPO, 'backend', 'requirements.lock'))
    markers = {canonicalize_name(n): mk for entries in FILES.values() for n, mk in entries}
    data = {name: pypi(name, versions[name]) for name in sorted(known)}
    problems = []
    for name, d in data.items():
        version, files = versions[name], d['urls']
        if not files or any(f['yanked'] for f in files):
            problems.append('%s %s is yanked or has no files' % (name, version))
            continue
        newest = max(f['upload_time_iso_8601'] for f in files)
        if newest >= cutoff:
            problems.append('%s %s was published %s: younger than %d days' % (name, version, newest[:10], args.min_age))
        python = d['info'].get('requires_python')
        if python and not Requirement('python' + python).specifier.contains(PYTHON + '.0'):
            problems.append('%s %s needs Python %s' % (name, version, python))
        for text in d['info'].get('requires_dist') or []:
            dep = Requirement(text)
            env = [dict(python_version=PYTHON, python_full_version=PYTHON + '.0', os_name=o, sys_platform=s,
                        platform_system=p, platform_machine='', platform_python_implementation='CPython',
                        implementation_name='cpython', implementation_version=PYTHON + '.0', platform_release='',
                        platform_version='', extra='')
                   for o, s, p in (('posix', 'linux', 'Linux'), ('posix', 'darwin', 'Darwin'), ('nt', 'win32', 'Windows'))]
            if dep.marker and not any(dep.marker.evaluate(e) for e in env):
                continue
            dep_name = canonicalize_name(dep.name)
            have = versions.get(dep_name) if dep_name in known else lock.get(dep_name)
            if have is None:
                problems.append('%s %s needs %s, which neither these files nor requirements.lock pin' % (name, version, dep))
            elif not dep.specifier.contains(Version(have), prereleases=True):
                problems.append('%s %s needs %s, pinned is %s' % (name, version, dep, have))
    if problems:
        sys.exit('\n'.join(['not written:'] + ['  ' + p for p in problems]))

    stale = []
    for rel, entries in FILES.items():
        out = HEADERS[rel] + [
            '#',
            '# Written by scripts/lock-build-requirements.py - do not edit by hand. To move a version (on purpose,',
            '# after checking the release notes; at least %d days old, like every other dependency):' % args.min_age,
            '#   python3 scripts/lock-build-requirements.py --set <name>==<version>',
            '# It reads PyPI\'s JSON API only. tests/build_requirements_pinned.test.py checks the form of this file.',
            '',
        ]
        for name, _ in entries:
            name = canonicalize_name(name)
            marker = markers[name]
            hashes = sorted({f['digests']['sha256'] for f in data[name]['urls']})
            out.append('%s==%s%s \\' % (name, versions[name], ' ; ' + marker if marker else ''))
            for i, h in enumerate(hashes):
                out.append('    --hash=sha256:%s%s' % (h, ' \\' if i < len(hashes) - 1 else ''))
            out.append('    # published %s' % max(f['upload_time_iso_8601'] for f in data[name]['urls'])[:10])
        text = '\n'.join(out) + '\n'
        path = os.path.join(REPO, rel)
        if args.check:
            if not os.path.exists(path) or open(path, encoding='utf-8').read() != text:
                stale.append(rel)
            continue
        with open(path, 'w', encoding='utf-8') as f:
            f.write(text)
        print('%s: %d packages' % (rel, len(entries)))
    if stale:
        sys.exit('differs from PyPI for its pins: %s' % ', '.join(stale))
    if args.check:
        print('up to date: %s' % ', '.join(FILES))


if __name__ == '__main__':
    main()
