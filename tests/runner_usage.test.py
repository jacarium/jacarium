#!/usr/bin/env python3
"""
What the Files menu's line is told on a server (backend/runner/fslib.py FolderUsage, the runner's `fs.usage`):
how much one user's folder takes, and how much room its file system has left.

Proved on a temp directory, with a clock of the test's own (nothing sleeps, nothing outside the directory is read):
  - the folder is measured as `du` measures it: everything below it - what Files never lists (.git, .trash)
    included - a file with two names once, a link never followed;
  - the answer is KEPT: asking again does not walk again; when it is older than `max_age` the old answer is
    given at once and ONE walk is started for the next question - never one walk per question;
  - a slow walk is repeated less often (twenty times as long as it took);
  - the room left is read every time (it costs nothing) and is the file system's own;
  - a tree bigger than the cap stops being walked, and says so.

Run: python3 tests/runner_usage.test.py
"""
import os
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'backend', 'runner'))
import fslib  # noqa: E402

results = []


def check(name, passed, detail=''):
    results.append((name, bool(passed)))
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({detail})' if detail and not passed else ''}")


def wait_for(fn, seconds=5.0):
    end = time.time() + seconds
    while time.time() < end:
        if fn():
            return True
        time.sleep(0.01)
    return False


with tempfile.TemporaryDirectory(prefix='jacarium-usage-test-') as base:
    root = os.path.join(base, 'acc-synthetic')
    outside = os.path.join(base, 'outside')
    os.makedirs(os.path.join(root, 'notes', '.git'))
    os.makedirs(os.path.join(root, '.trash'))
    os.makedirs(outside)
    blob = b'x' * 65536
    for rel in ('notes/a.bin', 'notes/.git/pack.bin', '.trash/old.bin'):
        with open(os.path.join(root, rel), 'wb') as handle:
            handle.write(blob)
    with open(os.path.join(outside, 'big.bin'), 'wb') as handle:
        handle.write(blob * 8)
    os.link(os.path.join(root, 'notes', 'a.bin'), os.path.join(root, 'notes', 'same-file.bin'))
    os.symlink(outside, os.path.join(root, 'door'))
    one = os.lstat(os.path.join(root, 'notes', 'a.bin')).st_blocks * 512

    now = [1000.0]
    usage = fslib.FolderUsage(root, max_age=30.0, clock=lambda: now[0])
    first = usage.get()
    check('everything below the folder counts: what Files never lists (.git, .trash) too', first['used'] >= 3 * one and first['entries'] == 8, str(first))
    check('...a file with two names once, and a link is never followed out of the folder', first['used'] < 4 * one + 65536, str(first))
    vfs = os.statvfs(root)
    check('the size and the room left are the file system\'s own', first['total'] == vfs.f_blocks * vfs.f_frsize and 0 <= first['free'] <= first['total'] and first['measuredAt'], str(first))
    check('the first question walks once', usage.walks == 1)

    with open(os.path.join(root, 'notes', 'new.bin'), 'wb') as handle:
        handle.write(blob)
    for _ in range(50):
        again = usage.get()
    check('the answer is kept: fifty more questions walk nothing', usage.walks == 1 and again['used'] == first['used'], f'{usage.walks}')

    now[0] += 31.0
    walked = threading.Event()
    release = threading.Event()
    real = usage.measure

    def slow():
        walked.set()
        release.wait(5)
        return real()
    usage.measure = slow
    stale = [usage.get() for _ in range(20)]
    check('older than max_age: the old answer at once, and ONE walk in the background however many ask', walked.wait(5) and all(s['used'] == first['used'] for s in stale) and usage.walks == 1 and usage.walking, f'{usage.walks}')
    release.set()
    check('...the next question has the new number', wait_for(lambda: usage.walks == 2) and usage.get()['used'] >= first['used'] + one, str(usage.get()))
    usage.measure = real

    usage.took = 10.0   # (a walk that took ten seconds)
    now[0] += 100.0
    usage.get()
    time.sleep(0.05)
    check('a slow walk is repeated less often: not before twenty times as long as it took', usage.walks == 2, f'{usage.walks}')
    now[0] += 150.0
    usage.get()
    check('...and then again', wait_for(lambda: usage.walks == 3), f'{usage.walks}')

    capped = fslib.FolderUsage(root, max_entries=3, clock=lambda: now[0]).get()
    check('a tree bigger than the cap stops being walked, and says so', capped['capped'] is True and capped['entries'] == 4, str(capped))
    gone = fslib.FolderUsage(os.path.join(base, 'not-there'), clock=lambda: now[0]).get()
    check('a folder that is not there: nothing used, no size, no error', gone['used'] == 0 and gone['total'] is None and gone['free'] is None, str(gone))

failed = [name for name, ok in results if not ok]
print()
print(f'{len(results) - len(failed)}/{len(results)} checks passed')
sys.exit(1 if failed else 0)
