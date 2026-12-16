#!/usr/bin/env python3
"""Write .github/copr/requirements.txt: copr-cli and every package it needs, each at one exact version with the
sha256 of every file PyPI publishes for that version (sdist and wheels), for
`pip install --require-hashes --no-deps -r .github/copr/requirements.txt` in .github/workflows/copr.yml.

Reads PyPI's JSON API only (https://pypi.org/pypi/<name>/json); downloads no package and runs no package code.
The tree is resolved for the workflow's runner (CPython 3.12 on Linux x86_64): the newest release of each
package that every requirement allows, that is not a pre-release or yanked, and whose files are all at least
--min-age days old (the project's dependency cooldown).

Needs python3 with pip (for pip's own copy of `packaging`); nothing is installed.

Run: python3 .github/scripts/copr-requirements.py [--copr-cli 2.6] [--min-age 7] [--out .github/copr/requirements.txt]
"""
import argparse
import datetime
import json
import os
import sys
import urllib.request

from pip._vendor.packaging.requirements import Requirement
from pip._vendor.packaging.utils import canonicalize_name
from pip._vendor.packaging.version import InvalidVersion, Version

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# The runner of copr.yml: ubuntu-24.04, its own python3
RUNNER = dict(python_version='3.12', python_full_version='3.12.3', os_name='posix', sys_platform='linux',
              platform_system='Linux', platform_machine='x86_64', platform_python_implementation='CPython',
              implementation_name='cpython', implementation_version='3.12.3', platform_release='',
              platform_version='', extra='')

_cache = {}


def pypi(path):
    if path not in _cache:
        req = urllib.request.Request('https://pypi.org/pypi/%s/json' % path, headers={'Accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=60) as r:
            _cache[path] = json.load(r)
    return _cache[path]


def resolve(root, cutoff):
    """{name: version} and {name: [(requirement, wanted by)]} for root and everything it needs on the runner."""
    wanted = {canonicalize_name(root.name): [(root, None)]}
    chosen = {}
    changed = True
    while changed:
        changed = False
        for name in list(wanted):
            reqs = [r for r, _ in wanted[name]]
            extras = sorted({e for r in reqs for e in r.extras})
            fits = []
            for text, files in pypi(name)['releases'].items():
                try:
                    version = Version(text)
                except InvalidVersion:
                    continue
                if version.is_prerelease or not files or any(f['yanked'] for f in files):
                    continue
                if max(f['upload_time_iso_8601'] for f in files) >= cutoff:
                    continue
                if all(r.specifier.contains(version) for r in reqs):
                    fits.append((version, text))
            if not fits:
                sys.exit('no release of %s fits %s before %s' % (name, ', '.join(str(r) for r in reqs), cutoff))
            pick = (max(fits)[1], tuple(extras))
            if chosen.get(name) == pick:
                continue
            chosen[name] = pick
            changed = True
            info = pypi('%s/%s' % (name, pick[0]))['info']
            python = info.get('requires_python')
            if python and not Requirement('python' + python).specifier.contains(RUNNER['python_full_version']):
                sys.exit('%s %s needs Python %s' % (name, pick[0], python))
            for text in info.get('requires_dist') or []:
                dep = Requirement(text)
                if dep.marker and not any(dep.marker.evaluate(dict(RUNNER, extra=e)) for e in [''] + extras):
                    continue
                entry = wanted.setdefault(canonicalize_name(dep.name), [])
                if not any(str(r) == str(dep) and by == name for r, by in entry):
                    entry.append((dep, name))
                    changed = True
    return {n: v for n, (v, _) in chosen.items()}, wanted


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--copr-cli', default='2.6', help='the copr-cli version to pin')
    ap.add_argument('--min-age', type=int, default=7, help='days a release must have been published')
    ap.add_argument('--out', default=os.path.join(REPO, '.github', 'copr', 'requirements.txt'))
    args = ap.parse_args()
    today = datetime.datetime.now(datetime.timezone.utc).date()
    cutoff = (today - datetime.timedelta(days=args.min_age)).isoformat()
    versions, wanted = resolve(Requirement('copr-cli==' + args.copr_cli), cutoff)

    out = [
        '# copr-cli for .github/workflows/copr.yml, with everything it needs: one exact version each, and the',
        '# sha256 of every file PyPI publishes for that version (sdist and wheels). Installed with',
        '#   python3 -m pip install --user --require-hashes --no-deps -r .github/copr/requirements.txt',
        '#',
        '# Written by .github/scripts/copr-requirements.py - do not edit by hand. To bump copr-cli or refresh the',
        '# rest (on purpose, after checking the release notes):',
        '#   python3 .github/scripts/copr-requirements.py --copr-cli <version>',
        '# It reads PyPI\'s JSON API only and takes the newest releases published at least %d days ago.' % args.min_age,
        '#',
        '# Resolved for CPython %s on Linux x86_64 (the runner, ubuntu-24.04), copr-cli %s, releases published' % (RUNNER['python_version'], args.copr_cli),
        '# before %s. copr and copr-cli are published as source only: pip builds their wheels on the runner.' % cutoff,
        '',
    ]
    for name in sorted(versions):
        data = pypi('%s/%s' % (name, versions[name]))
        files = sorted(data['urls'], key=lambda f: f['filename'])
        by = sorted({b for _, b in wanted[name] if b})
        out.append('%s==%s \\' % (name, versions[name]))
        hashes = sorted({f['digests']['sha256'] for f in files})
        for i, h in enumerate(hashes):
            out.append('    --hash=sha256:%s%s' % (h, ' \\' if i < len(hashes) - 1 else ''))
        out.append('    # published %s; %s' % (max(f['upload_time_iso_8601'] for f in files)[:10],
                                              'needed by ' + ', '.join(by) if by else 'the tool itself'))
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, 'w') as f:
        f.write('\n'.join(out) + '\n')
    print('%s: %d packages' % (args.out, len(versions)))


if __name__ == '__main__':
    main()
