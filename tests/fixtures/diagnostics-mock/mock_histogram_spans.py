"""SYNTHETIC journals that span days and months, for the Histogram's time buckets of an hour and of a day (a click
on a bar selects that bar's interval: tests/log_histogram_bar_window.test.py, tests/log-histogram-bar-window-frame.test.mjs).

Every value is invented: host node-02.example.test, documentation addresses (192.0.2.0/24), example.com names,
users exuserNN. Deterministic: nothing is random.

    spans_sosreport(base, name, first, last, every, plants) -> report dir
        A minimal sosreport tree (the journal, the `date` capture, the hostname) whose journal has one routine line
        every `every` seconds from `first` to `last` (exclusive) and, for each plant
        {'from', 'to', 'every', 'process', 'message'}, one line of that message every `every` seconds in [from, to).
    hours_sosreport(base) -> (report dir, plants)
        Ten days (2026-10-12 00:00 - 2026-10-22 00:00), a line a minute: the Histogram counts them by the hour.
    days_sosreport(base) -> (report dir, plants)
        149 days (2026-06-01 03:17 - 2026-10-28 03:17), a line every half hour: the Histogram counts them by the day,
        and - as with any real log - the first line is not at midnight.
    levels_sosreport(base) -> (report dir, plants)
        Ten days (2026-11-02 00:00 - 2026-11-12 00:00), a routine line every two minutes, counted by the hour, for
        the Window tag over the Messages and the Busiest sources (tests/log_histogram_window_messages.test.py,
        tests/log-histogram-window-messages-frame.test.mjs): a service (appd) that states its level writes in two
        adjacent hours - 14:00 (14 errors, 6 warnings, 120 info) and 15:00 (149 errors, 69 warnings, 240 info, and
        three kernel lines seen nowhere else) - and in the last hour of that day (30 warnings, to midnight); two
        hours of another day hold no line at all (LEVELS_QUIET: shorter than a capture gap, so their bars are there
        and empty). Each plant is {'from', 'to', 'count', 'process', 'level', 'message'}: `count` lines evenly
        through [from, to).
"""
import os
from datetime import datetime, timedelta

HOST = 'node-02.example.test'
NFS = 'nfs: server nfs01.example.com not responding, still trying'
SSH = 'Failed password for invalid user exuser07 from 192.0.2.77 port 40222 ssh2'

HOURS_FIRST, HOURS_LAST = datetime(2026, 10, 12, 0, 0, 0), datetime(2026, 10, 22, 0, 0, 0)
HOURS_PLANTS = [
    {'from': datetime(2026, 10, 14, 10, 20), 'to': datetime(2026, 10, 14, 10, 40), 'every': 2, 'process': 'kernel', 'message': NFS},
    {'from': datetime(2026, 10, 17, 23, 10), 'to': datetime(2026, 10, 17, 23, 50), 'every': 5, 'process': 'sshd', 'message': SSH},
]
DAYS_FIRST, DAYS_LAST = datetime(2026, 6, 1, 3, 17, 0), datetime(2026, 10, 28, 3, 17, 0)
DAYS_PLANTS = [
    {'from': datetime(2026, 8, 10, 9, 0), 'to': datetime(2026, 8, 10, 15, 0), 'every': 60, 'process': 'kernel', 'message': NFS},
    {'from': datetime(2026, 9, 20, 12, 0), 'to': datetime(2026, 9, 20, 18, 0), 'every': 60, 'process': 'sshd', 'message': SSH},
]

# the Window tag's fixture: a service that states its level, two adjacent hours that differ, an hour to midnight
LEVELS_FIRST, LEVELS_LAST = datetime(2026, 11, 2, 0, 0, 0), datetime(2026, 11, 12, 0, 0, 0)
LEVELS_QUIET = (datetime(2026, 11, 8, 3, 0), datetime(2026, 11, 8, 5, 0))     # no line at all: two empty bars
APP_ERROR = 'level=error msg="database connection refused" db=db01.example.com attempt=3'
APP_WARN = 'level=warn msg="slow query took too long" table=orders'
APP_INFO = 'level=info msg="request served" route=/api/items status=200'
OOM = 'Out of memory: Killed process 4711 (appd) total-vm:812345kB'
_A, _B, _C = datetime(2026, 11, 6, 14, 0), datetime(2026, 11, 6, 15, 0), datetime(2026, 11, 6, 23, 0)
LEVELS_PLANTS = [
    {'from': _A, 'to': _B, 'count': 14, 'process': 'appd', 'level': 'error', 'message': APP_ERROR},
    {'from': _A, 'to': _B, 'count': 6, 'process': 'appd', 'level': 'warning', 'message': APP_WARN},
    {'from': _A, 'to': _B, 'count': 120, 'process': 'appd', 'level': 'info', 'message': APP_INFO},
    {'from': _B, 'to': _B + timedelta(hours=1), 'count': 149, 'process': 'appd', 'level': 'error', 'message': APP_ERROR},
    {'from': _B, 'to': _B + timedelta(hours=1), 'count': 69, 'process': 'appd', 'level': 'warning', 'message': APP_WARN},
    {'from': _B, 'to': _B + timedelta(hours=1), 'count': 240, 'process': 'appd', 'level': 'info', 'message': APP_INFO},
    {'from': _B + timedelta(minutes=20), 'to': _B + timedelta(minutes=23), 'count': 3, 'process': 'kernel', 'level': 'other', 'message': OOM},
    {'from': _C, 'to': _C + timedelta(hours=1), 'count': 30, 'process': 'appd', 'level': 'warning', 'message': APP_WARN},
]


def _stamp(dt):
    return f"{dt.strftime('%b')} {dt.day:2d} {dt.strftime('%H:%M:%S')}"


def _routine(i):
    k = i % 4
    if k == 0:
        return 'systemd', 1, f'Started Session {i} of User exuser{i % 20:02d}.'
    if k == 1:
        return 'nginx', 2000 + i % 50, f'192.0.2.{i % 250} - - "GET /api/items/{i} HTTP/1.1" 200 {512 + i % 900} "https://app.example.com/"'
    if k == 2:
        return 'chronyd', 812, f'Selected source 192.0.2.{10 + i % 5} (ntp.example.com)'
    return 'crond', 3000 + i % 70, f'(exuser{i % 20:02d}) CMD (/usr/local/bin/rotate-cache --shard {i % 16})'


def spans_sosreport(base, name, first, last, every, plants, quiet=None):
    root = os.path.join(base, name)
    events = []
    t, i = first, 0
    while t < last:
        proc, pid, msg = _routine(i)
        if not (quiet and quiet[0] <= t < quiet[1]):       # (quiet: no routine line in [from, to))
            events.append((t, i, f'{_stamp(t)} {HOST} {proc}[{pid}]: {msg}'))
        t += timedelta(seconds=every)
        i += 1
    for p in plants:
        # a plant's lines: one every `every` seconds, or `count` of them evenly through [from, to)
        every_p = p['every'] if 'every' in p else (p['to'] - p['from']).total_seconds() / p['count']
        k = 0
        t = p['from']
        while t < p['to']:
            pid = '' if p['process'] == 'kernel' else '[4711]'
            events.append((t + timedelta(seconds=1), i, f"{_stamp(t + timedelta(seconds=1))} {HOST} {p['process']}{pid}: {p['message']}"))
            k += 1
            t = p['from'] + timedelta(seconds=int(k * every_p))
            i += 1
    events.sort(key=lambda e: (e[0], e[1]))
    path = os.path.join(root, 'sos_commands', 'logs', 'journalctl_--no-pager')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    end = last - timedelta(seconds=1)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(f"-- Logs begin at {first.strftime('%a %Y-%m-%d %H:%M:%S')} UTC, end at {end.strftime('%a %Y-%m-%d %H:%M:%S')} UTC. --\n")
        for _, _, line in events:
            f.write(line + '\n')
    stamp = end.strftime('%a %b %d %H:%M:%S UTC %Y\n')
    with open(os.path.join(root, 'date'), 'w', encoding='utf-8') as f:
        f.write(stamp)
    os.makedirs(os.path.join(root, 'sos_commands', 'date'), exist_ok=True)
    with open(os.path.join(root, 'sos_commands', 'date', 'date'), 'w', encoding='utf-8') as f:
        f.write(stamp)
    with open(os.path.join(root, 'hostname'), 'w', encoding='utf-8') as f:
        f.write(HOST + '\n')
    return root


def hours_sosreport(base):
    return spans_sosreport(base, 'sosreport-node-02-2026-10-21-hours', HOURS_FIRST, HOURS_LAST, 60, HOURS_PLANTS), HOURS_PLANTS


def days_sosreport(base):
    return spans_sosreport(base, 'sosreport-node-02-2026-10-28-days', DAYS_FIRST, DAYS_LAST, 1800, DAYS_PLANTS), DAYS_PLANTS


def levels_sosreport(base):
    return spans_sosreport(base, 'sosreport-node-02-2026-11-11-levels', LEVELS_FIRST, LEVELS_LAST, 120, LEVELS_PLANTS, quiet=LEVELS_QUIET), LEVELS_PLANTS
