#!/usr/bin/env python3
"""
The server runner's Files library (backend/runner/fslib.py), on a temp directory - no server, no container, no
network, standard library only.

Hidden names ("Show hidden files"):
  - by default a listing has no name an explorer hides (the version-control stores, node_modules, .DS_Store,
    Thumbs.db, .obsidian); asked (include_hidden) it has them - of the folder listed only, nothing below;
  - they are reachable either way (read, list, count, delete), so a tab that is open stays usable;
  - the INTERNAL names - the folder's own trash, the ssh keys, the stored passwords, the atomic write's temp
    files - are never listed and never reachable, asked or not;
  - the walks of the whole tree (Move to Folder's targets, Find in Files, counts) never enter a hidden folder;
  - no new entry can be given a hidden or an internal name.

The version-control folders here are synthetic directories made by this test, not repositories.

The trash (what Delete moved into the folder's own .trash/):
  - Delete writes a note beside the entry (.trash/.info): its name, where it was, when, how much it holds;
  - trash_list: the items newest first with the totals; trash_totals: the same totals, kept until the trash
    changes (nothing is walked again: the sizes were measured once, at Delete);
  - an item without a note (deleted by an older runner, or moved into .trash in a terminal) is listed, its place
    unknown; Restore puts it at the top level, or where it is told;
  - trash_restore: back where it was - folders that are gone are made again; something is there now: 'exists',
    or, asked to keep both, back under a free name;
  - trash_delete / trash_empty: gone for good, and only what is in the trash;
  - an item is named by an id, never a path: ids that try to leave the trash, restore targets that try to leave
    the folder, notes that were tampered with and links planted in the trash change nothing outside.

Run: python3 tests/runner_fslib.test.py
"""
import json
import os
import shutil
import stat as statmod
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, 'backend', 'runner'))
import fslib  # noqa: E402

TMP = os.path.realpath(tempfile.mkdtemp(prefix='jrf-'))
results = []


def check(name, passed, detail=''):
    results.append((name, bool(passed)))
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({detail})' if detail and not passed else ''}")


def write(root, rel, text='x\n'):
    absolute = os.path.join(root, *rel.split('/'))
    os.makedirs(os.path.dirname(absolute), exist_ok=True)
    with open(absolute, 'w', encoding='utf-8') as handle:
        handle.write(text)
    return absolute


def code_of(fn):
    try:
        fn()
    except fslib.FsError as error:
        return error.code
    return None


def names(part):
    return [f['path'] for f in part['folders']] + [f['path'] for f in part['files']]


VCS = '.' + 'git'   # (a synthetic folder of that name: nothing here is a repository)


def hidden_names():
    root = os.path.join(TMP, 'hidden')
    os.makedirs(root)
    for rel in ['notes.md', '.bashrc', '.config/app.toml', 'src/main.py', f'src/{VCS}/HEAD', 'src/node_modules/pkg/index.js',
                f'{VCS}/config', f'{VCS}/objects/ab/cdef', 'node_modules/pkg/README.md', '.DS_Store', 'Thumbs.db', '.obsidian/app.json', '.hg/store', '.svn/entries',
                '.trash/20260101-000000-aaaa/old.md', '.ssh/id_synthetic', '.git-credentials', '.notes.md.0a1b2c.jacarium-tmp']:
        write(root, rel, f'{rel}\n')
    lib = fslib.FsLibrary(root)

    default = lib.list('')
    check('default listing: the dot names that always were listed, and nothing an explorer hides',
          names(default) == ['.config', 'src', '.bashrc', 'notes.md'], names(default))
    asked = lib.list('', None, include_hidden=True)
    check('asked: the hidden names too - the version-control stores, node_modules, .DS_Store, Thumbs.db, .obsidian - folders first',
          names(asked) == ['.config', VCS, '.hg', '.obsidian', '.svn', 'node_modules', 'src', '.bashrc', '.DS_Store', 'notes.md', 'Thumbs.db'] and asked['total'] == 11, names(asked))
    internal = {'.trash', '.ssh', '.git-credentials', '.notes.md.0a1b2c.jacarium-tmp'}
    check('the internal names are never listed, asked or not: the trash, the keys, the stored passwords, the temp files',
          not internal & set(names(asked)) and not internal & set(names(default)))
    check('only exactly True asks: None, "yes", 1 are the default listing',
          all(names(lib.list('', None, include_hidden=v)) == names(default) for v in (None, 'yes', 1, False)))

    inside = lib.list(VCS, None, include_hidden=True)
    check('a hidden folder is listed when IT is asked for: its direct children, nothing below', names(inside) == [f'{VCS}/objects', f'{VCS}/config'], names(inside))
    check('...and nested ones are listed where they are', names(lib.list('src', None, include_hidden=True)) == [f'src/{VCS}', 'src/node_modules', 'src/main.py']
          and names(lib.list('src')) == ['src/main.py'])
    check('a hidden folder is reachable without the option too (an open tab stays usable when hidden files go off)',
          names(lib.list(VCS)) == [f'{VCS}/objects', f'{VCS}/config'] and lib.read(f'{VCS}/config')['content'] == f'{VCS}/config\n')

    refused = [code_of(lambda p=p: lib.list(p, None, include_hidden=True)) for p in ('.trash', '.ssh', '.trash/20260101-000000-aaaa')]
    refused += [code_of(lambda p=p: lib.read(p)) for p in ('.ssh/id_synthetic', '.git-credentials', '.trash/20260101-000000-aaaa/old.md', '.notes.md.0a1b2c.jacarium-tmp')]
    refused += [code_of(lambda: lib.write('.ssh/authorized_keys', 'x', force=True)), code_of(lambda: lib.remove('.ssh')), code_of(lambda: lib.remove('.git-credentials')),
                code_of(lambda: lib.move('notes.md', '.ssh')), code_of(lambda: lib.move('notes.md', '.trash')), code_of(lambda: lib.rename('.trash', 'bin')),
                code_of(lambda: lib.duplicate('.git-credentials')), code_of(lambda: lib.create_file('.ssh', 'config', 'x')), code_of(lambda: lib.count(['.ssh']) if False else lib.resolve_inside('.ssh'))]
    check('the internal names are not reachable: list, read, write, delete, move into, rename, duplicate, create inside', all(c == 'invalid-path' for c in refused), refused)
    check('...and nothing of them changed', sorted(os.listdir(os.path.join(root, '.ssh'))) == ['id_synthetic'] and os.path.isfile(os.path.join(root, '.git-credentials'))
          and os.listdir(os.path.join(root, '.trash')) == ['20260101-000000-aaaa'] and os.path.isfile(os.path.join(root, 'notes.md')))
    # Run and Open Terminal go through the same door (backend/runner/agent.py: file_target -> resolve_inside(kind='anyfile'),
    # op_term_start -> resolve_inside(kind='folder')): the internal names are refused there, the hidden ones are not
    run_refused = [code_of(lambda p=p: lib.resolve_inside(p, kind='anyfile')) for p in ('.ssh/id_synthetic', '.git-credentials', '.trash/20260101-000000-aaaa/old.md', '.notes.md.0a1b2c.jacarium-tmp')]
    run_refused += [code_of(lambda p=p: lib.resolve_inside(p, kind='folder', allow_root=True)) for p in ('.ssh', '.trash', '.trash/20260101-000000-aaaa')]
    check('Run and Open Terminal refuse the internal names: the keys, the stored passwords, the trash, a temp file', all(c == 'invalid-path' for c in run_refused), run_refused)
    check('...and accept a name an explorer hides: a file in a version-control folder, and that folder for a terminal',
          lib.resolve_inside(f'{VCS}/config', kind='anyfile')[0] == os.path.join(root, VCS, 'config') and lib.resolve_inside(VCS, kind='folder', allow_root=True)[0] == os.path.join(root, VCS))
    check('a count leaves an internal name out', lib.count(['.ssh', '.trash', 'notes.md']) == {'files': 1, 'folders': 0, 'inside': 0, 'capped': False}, lib.count(['.ssh', '.trash', 'notes.md']))

    folders = lib.folders()['folders']
    check('Move to Folder\'s targets: the walk never enters a hidden folder (nor names it)', folders == ['.config', 'src'], folders)
    searched = sorted(d['path'] for d in lib.read_all()['documents'])
    check('Find in Files: the walk reads no hidden folder, and nothing internal', searched == ['.bashrc', '.config/app.toml', 'notes.md', 'src/main.py'], searched)
    check('a hidden folder can be counted for its delete confirmation; a folder\'s count does not enter the hidden folders in it',
          lib.count([VCS])['inside'] == 2 and lib.count(['src'])['inside'] == 1, [lib.count([VCS]), lib.count(['src'])])

    bad = [code_of(lambda n=n: lib.create_folder('', n)) for n in (VCS, 'node_modules', '.trash', '.ssh', '.obsidian')] + [code_of(lambda n=n: lib.create_file('', n, '')) for n in ('.git-credentials', '.DS_Store', 'x.jacarium-tmp')]
    bad.append(code_of(lambda: lib.rename('notes.md', '.ssh')))
    check('no new entry is given a hidden or an internal name', all(c == 'invalid-name' for c in bad), bad)

    gone = lib.remove(f'src/{VCS}')
    check('a hidden folder can be deleted: it goes to the folder\'s trash like any other', gone['folder'] is True and not os.path.exists(os.path.join(root, 'src', VCS))
          and any(os.path.isfile(os.path.join(root, '.trash', slot, VCS, 'HEAD')) for slot in os.listdir(os.path.join(root, '.trash'))))

    big = os.path.join(TMP, 'big')
    os.makedirs(os.path.join(big, VCS))
    for i in range(25):
        write(big, f'{VCS}/obj{i:02d}')
    small = fslib.FsLibrary(big, limits={'listChunk': 10})
    first = small.list(VCS, None, include_hidden=True)
    second = small.list(VCS, first['next'], include_hidden=True)
    check('a large hidden folder comes in chunks, as any folder (the limits are what they were)', len(first['files']) == 10 and first['total'] == 25 and first['next'] == {'token': 'offset', 'offset': 10}
          and second['files'][0]['path'] == f'{VCS}/obj10' and fslib.LIMITS['listChunk'] == 5000 and fslib.LIMITS['maxFolders'] == 5000)


def tree_of(root):
    """Every path below root (files and folders, links as 'path@'), sorted: what is on disk."""
    out = []
    for folder, dirs, files in os.walk(root):
        for name in dirs + files:
            absolute = os.path.join(folder, name)
            out.append(os.path.relpath(absolute, root) + ('@' if os.path.islink(absolute) else ''))
    return sorted(out)


def trash():
    root = os.path.join(TMP, 'trash')
    outside = os.path.join(TMP, 'outside')
    os.makedirs(root)
    os.makedirs(outside)
    write(outside, 'secret.md', 'SECRET\n')
    write(outside, 'keep/inner.md', 'KEEP\n')
    for rel, text in [('notes.md', 'notes\n'), ('docs/guide.md', 'g' * 1000), ('docs/deep/a.txt', 'a' * 300), ('docs/deep/b.txt', 'b' * 200), ('plan.md', 'plan v1\n'), ('.ssh/id_synthetic', 'key\n')]:
        write(root, rel, text)
    lib = fslib.FsLibrary(root)
    info_dir = os.path.join(root, '.trash', '.info')

    check('no trash yet: an empty list, zero totals, and nothing is created by asking', lib.trash_list() == {'items': [], 'count': 0, 'size': 0, 'capped': False}
          and lib.trash_totals() == {'count': 0, 'size': 0, 'capped': False} and not os.path.exists(os.path.join(root, '.trash')))

    gone = lib.remove('notes.md')
    slot = gone.get('trash')
    check('Delete moves the file into a slot of .trash and says which', fslib.TRASH_SLOT.match(slot or '') and os.path.isfile(os.path.join(root, '.trash', slot, 'notes.md')) and not os.path.exists(os.path.join(root, 'notes.md')), gone)
    notes = [json.load(open(os.path.join(info_dir, n))) for n in os.listdir(info_dir)]
    check('...and writes its note: the name, where it was, when, its size', len(notes) == 1 and notes[0]['name'] == 'notes.md' and notes[0]['path'] == 'notes.md' and notes[0]['folder'] is False
          and notes[0]['size'] == 6 and notes[0]['files'] == 1 and abs(notes[0]['deletedAt'] - time.time() * 1000) < 60000, notes)
    check('the note and the trash are the user\'s alone (0700 / 0600)', statmod.S_IMODE(os.lstat(os.path.join(root, '.trash')).st_mode) == 0o700 and statmod.S_IMODE(os.lstat(info_dir).st_mode) == 0o700
          and all(statmod.S_IMODE(os.lstat(os.path.join(info_dir, n)).st_mode) == 0o600 for n in os.listdir(info_dir)))
    time.sleep(0.02)
    lib.remove('docs')
    listed = lib.trash_list()
    check('the trash lists both, newest first, a folder with all it holds: name, place, time, size, files', [(i['name'], i['path'], i['folder'], i['size'], i['files']) for i in listed['items']]
          == [('docs', 'docs', True, 1500, 3), ('notes.md', 'notes.md', False, 6, 1)] and listed['count'] == 2 and listed['size'] == 1506 and listed['items'][0]['deletedAt'] >= listed['items'][1]['deletedAt'], listed)
    check('an item is an id and facts: no path of the disk leaves the library', all(sorted(i) == ['capped', 'deletedAt', 'files', 'folder', 'id', 'name', 'path', 'size'] for i in listed['items']) and TMP not in json.dumps(listed))
    check('the trash is still not a place of the tree: not listed with hidden files shown, not reachable', '.trash' not in names(lib.list('', None, include_hidden=True)) and code_of(lambda: lib.list('.trash')) == 'invalid-path'
          and code_of(lambda: lib.read(f'.trash/{slot}/notes.md')) == 'invalid-path' and '.trash' not in lib.folders()['folders'])

    # the totals: kept until the trash changes
    measured = []
    real_measure = lib._measure
    lib._measure = lambda absolute: (measured.append(absolute), real_measure(absolute))[1]
    real_items = lib._trash_items
    walked = []
    lib._trash_items = lambda: (walked.append(1), real_items())[1]
    first = lib.trash_totals()
    again = [lib.trash_totals() for _ in range(5)]
    check('the totals: count and size, without measuring anything again (the sizes are the notes\')', first == {'count': 2, 'size': 1506, 'capped': False} and measured == [], [first, measured])
    check('...and asked again they are the kept ones: the trash is not even read', all(t == first for t in again) and len(walked) == 1, len(walked))
    lib.trash_list()
    check('listing measures nothing either', measured == [])
    lib.remove('plan.md')
    check('a Delete changes them at once (one measure: the entry deleted)', lib.trash_totals() == {'count': 3, 'size': 1506 + 8, 'capped': False} and len(measured) == 1, [lib.trash_totals(), measured])
    lib._measure = real_measure
    lib._trash_items = real_items
    capped_lib = fslib.FsLibrary(root, limits={'maxCount': 2})
    write(root, 'many/1', 'x')
    write(root, 'many/2', 'x')
    write(root, 'many/3', 'x')
    capped_lib.remove('many')
    check('a very large folder is measured up to the library\'s count limit, and says so', capped_lib.trash_totals()['capped'] is True and [i['capped'] for i in capped_lib.trash_list()['items'] if i['name'] == 'many'] == [True])
    by_name = lambda name: next(i for i in lib.trash_list()['items'] if i['name'] == name)   # noqa: E731
    lib.trash_delete([by_name('many')['id']])

    # restore: where it was
    write(root, 'plan.md', 'plan v2\n')
    plan = by_name('plan.md')
    check('Restore where something is now: "exists" - nothing moved, nothing replaced', code_of(lambda: lib.trash_restore(plan['id'])) == 'exists' and open(os.path.join(root, 'plan.md')).read() == 'plan v2\n'
          and by_name('plan.md')['id'] == plan['id'])
    kept = lib.trash_restore(plan['id'], keep_both=True)
    check('...asked to keep both: it comes back under a free name, the other untouched', kept == {'id': plan['id'], 'path': 'plan 2.md', 'folder': False, 'renamed': True}
          and open(os.path.join(root, 'plan 2.md')).read() == 'plan v1\n' and open(os.path.join(root, 'plan.md')).read() == 'plan v2\n', kept)
    check('...and it is out of the trash, its slot and its note with it', 'plan.md' not in [i['name'] for i in lib.trash_list()['items']] and not os.path.exists(os.path.join(root, '.trash', plan['id']))
          and len(os.listdir(info_dir)) == 2 and lib.trash_totals() == {'count': 2, 'size': 1506, 'capped': False})
    docs = by_name('docs')
    back = lib.trash_restore(docs['id'])
    check('a folder comes back where it was, with all it held', back['path'] == 'docs' and back['folder'] is True and back['renamed'] is False
          and sorted(os.listdir(os.path.join(root, 'docs', 'deep'))) == ['a.txt', 'b.txt'] and os.path.getsize(os.path.join(root, 'docs', 'guide.md')) == 1000)
    lib.remove('docs/deep/a.txt')
    shutil.rmtree(os.path.join(root, 'docs'))
    deep = by_name('a.txt')
    check('the note says where it was, below folders', deep['path'] == 'docs/deep/a.txt')
    back = lib.trash_restore(deep['id'])
    check('Restore when its folders are gone: they are made again', back['path'] == 'docs/deep/a.txt' and os.path.getsize(os.path.join(root, 'docs', 'deep', 'a.txt')) == 300 and os.listdir(os.path.join(root, 'docs')) == ['deep'])
    check('Restore of what is not in the trash (any more): not-found', code_of(lambda: lib.trash_restore(deep['id'])) == 'not-found' and code_of(lambda: lib.trash_restore('20260101-000000-0a0b0c0d')) == 'not-found')
    lib.remove('docs/deep/a.txt')
    moved = lib.trash_restore(by_name('a.txt')['id'], to='')
    check('Restore to a folder that is named instead: there (\'\' is the top level)', moved['path'] == 'a.txt' and os.path.isfile(os.path.join(root, 'a.txt')))

    # legacy: no note
    legacy_slot = os.path.join(root, '.trash', '20250102-030405-0a1b2c3d')
    write(root, '.trash/20250102-030405-0a1b2c3d/report.md', 'r' * 50)
    write(root, '.trash/loose.txt', 'l' * 7)
    write(root, '.trash/loose-dir/x.md', 'x' * 11)
    os.mkdir(os.path.join(root, '.trash', '20250102-030405-ffffffff'))   # (a slot left empty)
    listed = lib.trash_list()
    legacy = {i['name']: i for i in listed['items']}
    check('items without a note are listed: a slot of an older runner, a file and a folder moved into .trash by hand - their place unknown, sizes measured',
          legacy['report.md']['path'] is None and legacy['report.md']['size'] == 50 and legacy['report.md']['id'] == '20250102-030405-0a1b2c3d' and legacy['loose.txt']['path'] is None
          and legacy['loose.txt']['size'] == 7 and legacy['loose-dir']['folder'] is True and legacy['loose-dir']['size'] == 11 and '20250102-030405-ffffffff' not in json.dumps(listed) and '.info' not in legacy, listed)
    check('...the old slot\'s time is the one in its name', legacy['report.md']['deletedAt'] == int(time.mktime(time.strptime('20250102-030405', '%Y%m%d-%H%M%S')) * 1000))
    check('...and they are measured once: a note is written for each', len(os.listdir(info_dir)) == len(listed['items']))
    back = lib.trash_restore(legacy['report.md']['id'])
    check('Restore of an item whose place is unknown: the top level', back['path'] == 'report.md' and os.path.getsize(os.path.join(root, 'report.md')) == 50 and not os.path.exists(legacy_slot))
    back = lib.trash_restore(legacy['loose-dir']['id'], to='docs/deep')
    check('...or the folder that is named', back['path'] == 'docs/deep/loose-dir' and os.path.isfile(os.path.join(root, 'docs', 'deep', 'loose-dir', 'x.md')))

    # traversal: ids, targets, notes, links
    lib.remove('report.md')
    report = by_name('report.md')
    before = (tree_of(outside), tree_of(root))
    bad_ids = ['..', '.', '', '../outside', f'../../{os.path.basename(outside)}', '.info', f'{report["id"]}/report.md', f'{report["id"]}/..', '/etc', os.path.join(outside, 'keep'), 'a\\b', 'x\0y',
               '../notes.md', '../.ssh', '..' + os.sep + 'docs', 42, None, ['x'], {'id': 'x'}]
    codes = [code_of(lambda i=i: lib.trash_restore(i)) for i in bad_ids] + [code_of(lambda i=i: lib.trash_restore(i, to='')) for i in bad_ids]
    check('Restore refuses an id that is not one item of the trash: .., a path, an absolute path, the notes folder, a non-string', all(c == 'not-found' for c in codes), codes)
    deleted = lib.trash_delete(bad_ids)
    check('Delete permanently refuses them too: nothing is deleted', deleted['deleted'] == 0 and len(deleted['failed']) == len(bad_ids) and all(f['code'] == 'not-found' for f in deleted['failed']), deleted)
    bad_targets = ['..', '../outside', f'../{os.path.basename(outside)}', '/tmp', outside, 'docs/../..', './docs', 'docs//deep', 'a\\b', 'x\0y', '.ssh', '.trash', '.trash/.info', 'docs/.ssh', 'C:/x']
    codes = [code_of(lambda t=t: lib.trash_restore(report['id'], to=t)) for t in bad_targets]
    check('Restore refuses a target outside the folder or inside an internal name: .., absolute, the keys, the trash itself', all(c == 'invalid-path' for c in codes), codes)
    os.symlink(outside, os.path.join(root, 'door'))
    os.symlink(os.path.join(outside, 'keep'), os.path.join(root, 'docs', 'door'))
    codes = [code_of(lambda t=t: lib.trash_restore(report['id'], to=t)) for t in ('door', 'door/keep', 'docs/door')]
    check('...and a target through a symbolic link', all(c == 'outside-root' for c in codes), codes)
    os.unlink(os.path.join(root, 'door'))
    os.unlink(os.path.join(root, 'docs', 'door'))
    check('after all of that nothing moved, in the folder or outside', (tree_of(outside), tree_of(root)) == before and by_name('report.md')['id'] == report['id'])

    note_path = os.path.join(info_dir, lib._trash_info_name(report['id']))
    forged = []
    for path_claim in ['../outside/planted.md', f'{outside}/planted.md', '.ssh/authorized_keys', '.trash/.info/x', 'docs/../../planted.md', 'docs/other-name.md', 42]:
        note = json.load(open(note_path))
        note['path'] = path_claim
        json.dump(note, open(note_path, 'w'))
        forged.append(code_of(lambda: lib.trash_restore(report['id'])))
    check('a note that was tampered with is not believed: its path is checked like any path (and must end in the item\'s own name)', all(c == 'invalid-path' for c in forged[:6]) and tree_of(outside) == before[0]
          and sorted(os.listdir(os.path.join(root, '.ssh'))) == ['id_synthetic'], forged)
    check('...a path that is not text is "unknown": the item goes to the top level', forged[6] is None and os.path.isfile(os.path.join(root, 'report.md')))
    lib.remove('report.md')
    report = by_name('report.md')
    note_path = os.path.join(info_dir, lib._trash_info_name(report['id']))
    for rubbish in ['{', '[]', '{"size": "big"}', '{"size": -4}', '']:
        open(note_path, 'w').write(rubbish)
        item = by_name('report.md')
        if not (item['size'] == 50 and item['path'] is None):
            check(f'a note that is rubbish ({rubbish!r}) is measured again', False, item)
    check('a note that is rubbish is thrown away: the item is measured again, its place unknown', by_name('report.md')['size'] == 50)
    os.unlink(note_path)
    os.symlink(os.path.join(outside, 'secret.md'), note_path)
    check('a note that is a link is not read (nor written through)', by_name('report.md')['size'] == 50 and open(os.path.join(outside, 'secret.md')).read() == 'SECRET\n')
    os.unlink(note_path)

    os.symlink(os.path.join(outside, 'keep'), os.path.join(root, '.trash', 'link-to-folder'))
    os.symlink(os.path.join(outside, 'secret.md'), os.path.join(root, '.trash', 'link-to-file'))
    linked = by_name('link-to-folder')
    check('a link planted in the trash is listed as one entry of no size - what it points at is not measured', linked['size'] == 0 and linked['folder'] is False and by_name('link-to-file')['size'] == 0)
    check('...is not restored', code_of(lambda: lib.trash_restore(linked['id'])) == 'outside-root' and code_of(lambda: lib.trash_restore(by_name('link-to-file')['id'], to='docs')) == 'outside-root')
    removed = lib.trash_delete([linked['id'], by_name('link-to-file')['id']])
    check('...and deleting it for good removes the link, never what it points at', removed['deleted'] == 2 and removed['failed'] == [] and tree_of(outside) == before[0] and not os.path.lexists(os.path.join(root, '.trash', 'link-to-folder')))

    # delete permanently, empty
    lib.remove('docs')
    lib.remove('a.txt')
    report = by_name('report.md')
    totals = lib.trash_totals()
    removed = lib.trash_delete([report['id'], 'no-such-item', by_name('loose.txt')['id']])
    check('Delete permanently: the named items are gone for good, with their notes; one that is not there is reported, the others still go',
          removed['deleted'] == 2 and removed['size'] == 57 and [f['id'] for f in removed['failed']] == ['no-such-item'] and not os.path.exists(os.path.join(root, '.trash', report['id']))
          and not os.path.exists(os.path.join(root, '.trash', 'loose.txt')) and lib.trash_totals() == {'count': totals['count'] - 2, 'size': totals['size'] - 57, 'capped': False}, removed)
    check('...and nothing else: the other items and the folder are as they were', sorted(i['name'] for i in lib.trash_list()['items']) == ['a.txt', 'docs', 'notes.md'] and os.path.isfile(os.path.join(root, 'plan.md')))
    os.symlink(outside, os.path.join(root, '.trash', 'door'))
    folder_before = [p for p in tree_of(root) if not p.startswith('.trash')]
    in_trash = lib.trash_totals()
    emptied = lib.trash_empty()
    check('Empty Trash: everything in it is gone - the notes, an empty slot, a planted link - and it says how much', emptied['deleted'] == 4 and in_trash['count'] == 4 and emptied['size'] == in_trash['size'] and emptied['size'] >= 306 and emptied['failed'] == 0
          and os.listdir(os.path.join(root, '.trash')) == [] and lib.trash_list()['items'] == [] and lib.trash_totals() == {'count': 0, 'size': 0, 'capped': False}, [emptied, os.listdir(os.path.join(root, '.trash'))])
    check('...and only the trash: the folder and what is outside are untouched', [p for p in tree_of(root) if not p.startswith('.trash')] == folder_before and tree_of(outside) == before[0])
    check('Empty Trash on an empty trash, and with no trash at all, is nothing', lib.trash_empty() == {'deleted': 0, 'size': 0, 'failed': 0} and fslib.FsLibrary(outside).trash_empty() == {'deleted': 0, 'size': 0}
          and not os.path.exists(os.path.join(outside, '.trash')))

    # a trash that is not a folder
    other = os.path.join(TMP, 'other')
    os.makedirs(other)
    write(other, 'a.md')
    os.symlink(outside, os.path.join(other, '.trash'))
    odd = fslib.FsLibrary(other)
    codes = [code_of(odd.trash_list), code_of(odd.trash_totals), code_of(odd.trash_empty), code_of(lambda: odd.trash_delete(['keep'])), code_of(lambda: odd.trash_restore('keep')), code_of(lambda: odd.remove('a.md'))]
    check('a .trash that is a link (out of the folder) is refused by every call: nothing is listed, restored, deleted or moved through it', all(c == 'outside-root' for c in codes) and tree_of(outside) == before[0]
          and os.path.isfile(os.path.join(other, 'a.md')), codes)


try:
    hidden_names()
    trash()
finally:
    shutil.rmtree(TMP, ignore_errors=True)

failed = [name for name, passed in results if not passed]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed" if not failed else f"\n{len(failed)} check(s) failed")
sys.exit(1 if failed else 0)
