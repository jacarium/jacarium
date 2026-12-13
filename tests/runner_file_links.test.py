#!/usr/bin/env python3
"""
What the [[file:...]] links (src/utils/fileLinks.js) ask of the SERVER host: `find` (the "Link to file" picker's
search) and `exists` (a link's "found / not found") of the runner's library (backend/runner/fslib.py), run for
real on a temp directory - the same tree and the same answers as the desktop's (tests/fs-library-file-links.test.mjs).
The whole path through the app and a running runner (the `fs.find` / `fs.exists` channels, one account's folder
unreachable from another's) is in tests/server_files.test.py.

Hermetic: a temp directory only, synthetic names, no account, no network, no process started.

  - find: names only; case ignored; a name that starts with the query before one that contains it, before a
    match in the folders only; every word must match; an empty query lists the first files; the limit holds
    and is capped; hidden folders, symbolic links and the library's own names are never answered;
  - exists: true for a regular file; false for a missing file and a folder; false - never an error, never a
    look outside - for "..", absolute paths, backslashes, drive letters, a symbolic link, a path through a
    linked directory, the trash and the other internal names;
  - the runner's operations (agent.py op_fs_find / op_fs_exists) hand both through; the app's channel
    (server_files.py) passes only a text query, a whole-number limit and a list of strings.

  python3 tests/runner_file_links.test.py
Exit code 0 = all checks passed, 1 = failure (details on stdout).
"""
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, 'backend', 'runner'))
import fslib  # noqa: E402

failures = 0


def check(name, passed, detail=''):
    global failures
    if not passed:
        failures += 1
    print(f"{'PASS' if passed else 'FAIL'}: {name}{'' if passed or not detail else ' - ' + str(detail)[:400]}")


TREE = [
    'README.md', 'run.md', 'Zeta.txt',
    'Runbooks/Sample triage.md', 'Runbooks/Sample rotation.md', 'Runbooks/prerun notes.md',
    'Drafts/Sample idea.md', 'Drafts/odd [1] 50% a|b.md', 'Drafts/Deep/Deeper/sample deep.md',
    'run/other.md', 'Scripts/sample.py', 'Scripts/data.bin',
    '.git/config', 'node_modules/pkg/sample index.js', '.trash/files/sample trashed.md', '.ssh/sample key',
]

work = os.path.realpath(tempfile.mkdtemp(prefix='runner-file-links-'))
try:
    root = os.path.join(work, 'library')
    outside = os.path.join(work, 'outside')
    for rel in TREE:
        os.makedirs(os.path.dirname(os.path.join(root, rel)), exist_ok=True)
        with open(os.path.join(root, rel), 'w', encoding='utf-8') as handle:
            handle.write(rel + '\n')
    os.makedirs(outside)
    with open(os.path.join(outside, 'sample secret.md'), 'w', encoding='utf-8') as handle:
        handle.write('SECRET\n')
    os.symlink(os.path.join(outside, 'sample secret.md'), os.path.join(root, 'sample link.md'))
    os.symlink(outside, os.path.join(root, 'linked-dir'))

    library = fslib.FsLibrary(root)

    def paths(query, **kw):
        return [f['path'] for f in library.find(query, **kw)['files']]

    print('\n--- find ---')
    hits = paths('sample', limit=50)
    check('"sample": every file whose name or path holds it, names that START with it first, case ignored',
          hits == ['Drafts/Sample idea.md', 'Runbooks/Sample rotation.md', 'Runbooks/Sample triage.md', 'Scripts/sample.py', 'Drafts/Deep/Deeper/sample deep.md'], json.dumps(hits))
    check('...never a hidden folder\'s file, the trash, a key folder or a symbolic link', not any(part in p for p in hits for part in ('node_modules', '.git', '.trash', '.ssh', 'link')))
    hits = paths('run', limit=50)
    check('"run": name starts with it, then name contains it, then folder only', hits[0] == 'run.md' and hits[1] == 'Runbooks/prerun notes.md'
          and sorted(hits[2:]) == ['Runbooks/Sample rotation.md', 'Runbooks/Sample triage.md', 'run/other.md'], json.dumps(hits))
    check('every word must match, in the name or the folders', paths('drafts idea') == ['Drafts/Sample idea.md'] and paths('deep sample') == ['Drafts/Deep/Deeper/sample deep.md'])
    check('a query with the path\'s own characters: brackets, a percent sign, a pipe', paths('odd [1] 50%') == ['Drafts/odd [1] 50% a|b.md'])
    check('nothing matches: an empty list, not an error', paths('no-such-name-here') == [])
    hits = paths('')
    check('an empty query lists the first files of the tree (the top level first), 8 by default', len(hits) == 8 and hits[:3] == ['README.md', 'run.md', 'Zeta.txt'], json.dumps(hits))
    check('the limit holds, and is capped at the library\'s own (50)', len(paths('sample', limit=2)) == 2 and len(paths('', limit=100000)) == 12
          and len(paths('', limit=-3)) == 1 and len(paths('', limit='many')) == 8 and len(paths('', limit=True)) == 8 and len(paths('', limit=None)) == 8)
    check('a query that is not text is an empty query', len(paths(None)) == 8 and len(paths({'a': 1})) == 8 and len(paths(7)) == 8)
    check('a traversal in the QUERY is only text to match: nothing outside is found', paths('../outside') == [] and paths('secret') == [] and paths(outside) == [])
    check('a tree larger than the walk says so (truncated)', fslib.FsLibrary(root, limits={'maxFolders': 1}).find('sample', limit=50)['truncated'] is True and library.find('sample')['truncated'] is False)

    print('\n--- exists ---')

    def exists(*asked):
        return library.exists(list(asked))['exists']

    answer = exists('README.md', 'Runbooks/Sample triage.md', 'Drafts/odd [1] 50% a|b.md', 'Drafts/Deep/Deeper/sample deep.md', 'Scripts/data.bin')
    check('regular files are there - with spaces, brackets, a percent sign, nested, of any kind', len(answer) == 5 and all(v is True for v in answer.values()), json.dumps(answer))
    answer = exists('Runbooks/Removed.md', 'Runbooks', 'Drafts/Deep', 'nope/x.md', 'readme.MD.bak')
    check('a missing file, a folder and a file in a missing folder are not', all(v is False for v in answer.values()), json.dumps(answer))
    escapes = ['../outside/sample secret.md', '..', '../../etc/hosts', 'Runbooks/../../outside/sample secret.md', 'Runbooks/../README.md', './README.md', 'Runbooks//Sample triage.md',
               os.path.join(outside, 'sample secret.md'), os.path.join(root, 'README.md'), '/etc/hosts', 'C:/Windows/win.ini', 'c:README.md', '..\\outside\\sample secret.md',
               'Runbooks\\Sample triage.md', 'sample link.md', 'linked-dir/sample secret.md', 'linked-dir', 'README.md\0.txt', '', '.trash/files/sample trashed.md', '.ssh/sample key',
               'README.md/', 'a/' * 40 + 'x.md']
    answer = exists(*escapes)
    check('"..", absolute paths (even the file\'s own), drive letters, backslashes, a symbolic link, a path through a linked directory, a NUL, the trash and the key folder: all "not there", none an error',
          len(answer) == len(escapes) and all(v is False for v in answer.values()), json.dumps([k for k, v in answer.items() if v is not False]))
    with open(os.path.join(outside, 'sample secret.md'), encoding='utf-8') as handle:
        check('...while the file outside really exists (the answer is the confinement, not luck)', handle.read() == 'SECRET\n')
    check('what is not text is left out; not a list is no question', library.exists(['README.md', 7, None, {'p': 1}])['exists'] == {'README.md': True}
          and library.exists('README.md')['exists'] == {} and library.exists(None)['exists'] == {})
    check('one question names a bounded number of paths', len(fslib.FsLibrary(root, limits={'maxExists': 2}).exists(['README.md', 'run.md', 'Zeta.txt'])['exists']) == 2)
    os.remove(os.path.join(root, 'README.md'))
    check('a file removed meanwhile is not there the next time it is asked', exists('README.md')['README.md'] is False)

    print('\n--- the runner\'s operations and the app\'s channel (static) ---')
    with open(os.path.join(REPO, 'backend', 'runner', 'agent.py'), encoding='utf-8') as handle:
        agent = handle.read()
    check('the runner has both operations, each handing the library\'s answer through',
          "def op_fs_find(self, a):\n        return self.library.find(a.get('query'), limit=a.get('limit'))" in agent
          and "def op_fs_exists(self, a):\n        return self.library.exists(a.get('paths'))" in agent)
    with open(os.path.join(REPO, 'backend', 'server_files.py'), encoding='utf-8') as handle:
        app = handle.read()
    check('the app\'s channels pass a text query, a whole-number limit and a list of strings to the user\'s own runner session',
          "if channel == 'fs.find':" in app and "if channel == 'fs.exists':" in app and "return run('fs.find', {'query': query if isinstance(query, str) else ''," in app
          and "return run('fs.exists', {'paths': [p for p in paths if isinstance(p, str)][:2000] if isinstance(paths, list) else []})" in app)
    with open(os.path.join(REPO, 'src', 'transport', 'serverBridge.js'), encoding='utf-8') as handle:
        bridge = handle.read()
    check('the browser\'s bridge has the two calls of the desktop\'s preload', "find: (query, options) => call('fs.find', query, options)," in bridge and "exists: (paths) => call('fs.exists', paths)," in bridge)
finally:
    shutil.rmtree(work, ignore_errors=True)

print(f"\n{'All checks passed' if failures == 0 else str(failures) + ' check(s) failed'}")
sys.exit(1 if failures else 0)
