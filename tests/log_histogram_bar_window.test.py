#!/usr/bin/env python3
"""Histogram: a bar of the chart is an interval a reader can name - the buckets start on the round times of their
step (backend/parsers/logtime.py bucket_plan(align=True), used by backend/parsers/log_histogram.py).

THE DEFECT: a window's buckets started at its first timestamp, so the bars of a log that begins at 03:17 were
"days" from 03:17 to 03:17, and with a From time of 10:07 (the date range's time of day, 4.14.0) half hours from
:07 to :37. A click on a bar tags the anomalies with the bar's interval (tests/log-histogram-bar-window-frame.test.mjs):
that interval is now the day, the hour, the ten minutes.

  - bucket_plan(align=True): every bucket starts on a multiple of the step counted from midnight, for each step; a
    timestamp's bucket (key_of) holds it; the window after a gap is aligned too and stays after the gap; without
    align the plan is what it was (the Audit pages: a window's buckets start at its first stamp);
  - the engine over SYNTHETIC journals (tests/fixtures/diagnostics-mock/mock_histogram_spans.py): bars of a day
    (149 days from 03:17), of an hour (ten days), of 10 minutes (one day), of a minute (From 10:07, To 11:59) and of
    30 minutes (From 10:07 over four days): each bar starts on its round time and counts exactly the journal's
    lines inside [start, start + step) - counted here from the journal itself - and no line is lost; an anomaly's
    from / to are bar boundaries; the planted burst and failed logins are in the bars of their times.
Run with the backend venv's Python: backend/venv/bin/python tests/log_histogram_bar_window.test.py
"""
import contextlib
import io
import os
import shutil
import sys
import tempfile
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
sys.path.insert(0, os.path.join(REPO, "backend"))
sys.path.insert(0, os.path.join(HERE, "fixtures", "diagnostics-mock"))

import mock_histogram_spans as spans  # noqa: E402
from parsers import log_histogram as eng  # noqa: E402
from parsers import log_window  # noqa: E402
from parsers import logtime  # noqa: E402
from parsers.sosreport import log_histogram as sosh  # noqa: E402

FAILED = 0


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:700]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def of_day(t):
    return t.hour * 3600 + t.minute * 60 + t.second


# ---------------------------------------------------------------- the plan
def stamps(first, count, every):
    return [first + timedelta(seconds=i * every) for i in range(count)]


for label, first, count, every, step in (
        ('a day', datetime(2026, 6, 1, 3, 17), 149 * 48, 1800, 86400),
        ('an hour', datetime(2026, 10, 12, 0, 7), 10 * 24 * 60 - 20, 60, 3600),
        ('30 minutes', datetime(2026, 10, 14, 10, 7), 4 * 24 * 60, 60, 1800),
        ('10 minutes', datetime(2026, 10, 14, 0, 3), 24 * 60 - 10, 60, 600),
        ('a minute', datetime(2026, 10, 14, 10, 7, 20), 113 * 6, 10, 60)):
    st = stamps(first, count, every)
    plan = logtime.bucket_plan(st, max_buckets=240, min_step=60, align=True)
    real = [it for it in plan['items'] if not it['gap']]
    check(f"buckets of {label}: the step is {step} s and every bucket starts on a multiple of it from midnight",
          plan['step_seconds'] == step and all(of_day(it['t']) % step == 0 for it in real), (plan['step_seconds'], [str(it['t']) for it in real[:3]]))
    check(f"buckets of {label}: the first holds the first stamp, the last the last, consecutive ones are a step apart",
          real[0]['t'] <= st[0] < real[0]['t'] + timedelta(seconds=step) and real[-1]['t'] <= st[-1] < real[-1]['t'] + timedelta(seconds=step)
          and all((b['t'] - a['t']).total_seconds() == step for a, b in zip(real, real[1:])), (str(real[0]['t']), str(real[-1]['t'])))
    keys = {it['t'] for it in real}
    bad = [t for t in st[::7] if not (plan['key_of'](t) in keys and plan['key_of'](t) <= t < plan['key_of'](t) + timedelta(seconds=step))]
    check(f"buckets of {label}: a stamp's bucket (key_of) is one of the plan's and holds the stamp", not bad, [str(t) for t in bad[:3]])
    plain = logtime.bucket_plan(st, max_buckets=240, min_step=60)
    check(f"buckets of {label}: without align the plan is what it was - the buckets start at the first stamp",
          plain['step_seconds'] == step and [it for it in plain['items'] if not it['gap']][0]['t'] == st[0].replace(microsecond=0) and plain['key_of'](st[0]) == st[0], str(plain['items'][0]['t']))

# two capture windows: the one after the gap is aligned, and stays after the gap
two = stamps(datetime(2026, 10, 12, 8, 3), 120, 60) + stamps(datetime(2026, 10, 14, 21, 47), 120, 60)
plan = logtime.bucket_plan(two, max_buckets=60, min_step=60, align=True)
real = [it for it in plan['items'] if not it['gap']]
step = plan['step_seconds']
second = [it for it in real if it['window'] == 1]
check("two capture windows: one gap, both windows' buckets on the round times, the second window's first bucket holds its first stamp and begins after the first window's last stamp",
      len(plan['gaps']) == 1 and all(of_day(it['t']) % step == 0 for it in real) and second and second[0]['start']
      and second[0]['t'] <= two[120] < second[0]['t'] + timedelta(seconds=step) and second[0]['t'] > two[119]
      and plan['key_of'](two[120]) == second[0]['t'] and plan['key_of'](two[0]) == real[0]['t'], (step, [str(it['t']) for it in second[:2]], plan['gaps']))
check("two capture windows: the gap's words are the stamps around it, not the buckets'", plan['gaps'][0]['from'] == '2026-10-12 10:03' and plan['gaps'][0]['to'] == '2026-10-14 21:47', plan['gaps'][0])

# ---------------------------------------------------------------- the engine over the journals
WORK = tempfile.mkdtemp(prefix="log-histogram-bar-window-")


def journal_times(root):
    """The time of every line of the fixture's journal, read here (the year is the fixture's)."""
    out = []
    with open(os.path.join(root, 'sos_commands', 'logs', 'journalctl_--no-pager'), encoding='utf-8') as f:
        for line in f:
            if line.startswith('--'):
                continue
            out.append(datetime.strptime('2026 ' + line[:15], '%Y %b %d %H:%M:%S'))
    return out


def analyse(root, start=None, end=None):
    with contextlib.redirect_stdout(io.StringIO()):
        page = sosh.parse(root)
        sel = [s["path"] for s in page["available_logs"] if s["checked"]]
        srcs, err = sosh.sources_for(root, sel)
    assert not err, err
    a, b = log_window.parse(start, end)
    return eng.analyse(eng.plan_items(srcs, a, b, workers=1), a, b, workers=1)


def bars(res):
    return [b for b in res['timeline']['buckets'] if not b['gap']]


def examine(name, root, start, end, step, first_bar, planted):
    res = analyse(root, start, end)
    a, b = log_window.parse(start, end)
    times = [t for t in journal_times(root) if (a is None or t >= a) and (b is None or t <= b)]
    bs = bars(res)
    tl = res['timeline']
    check(f"{name}: counted in bars of {step} s, the first at {first_bar}, every bar on a round time of the step",
          tl['step_seconds'] == step and bs[0]['t'] == first_bar and all(of_day(datetime.fromisoformat(x['t'])) % step == 0 for x in bs), (tl['step_seconds'], bs[0]['t']))
    wrong = []
    for x in bs:
        t0 = datetime.fromisoformat(x['t'])
        n = sum(1 for t in times if t0 <= t < t0 + timedelta(seconds=step))
        if n != x['n']:
            wrong.append((x['t'], x['n'], n))
    check(f"{name}: each bar counts exactly the journal's lines inside [its start, its start + the step) - {len(times):,} lines, none lost",
          not wrong and sum(x['n'] for x in bs) == len(times) == res['stats']['matched'], (wrong[:4], sum(x['n'] for x in bs), len(times), res['stats']['matched']))
    edges = {x['t'][:16] for x in bs} | {(datetime.fromisoformat(x['t']) + timedelta(seconds=step)).strftime('%Y-%m-%dT%H:%M') for x in bs}
    off = [(an['kind'], an['from'], an['to']) for an in res['anomalies'] if an['from'] not in edges or an['to'] not in edges or an['to'] <= an['from']]
    check(f"{name}: every anomaly's from / to are bar boundaries, the end after the start ({len(res['anomalies'])} anomalies)", res['anomalies'] and not off, off[:4])
    for text, at in planted:
        t0 = datetime.fromisoformat(at)
        t1 = t0 + timedelta(seconds=step)
        hit = [an for an in res['anomalies'] if text in (an.get('template') or '') + an['title']
               and an['from'] < t1.strftime('%Y-%m-%dT%H:%M') and an['to'] > t0.strftime('%Y-%m-%dT%H:%M')]
        check(f"{name}: the bar at {at} has an anomaly of the planted \"{text}\"", bool(hit), [(an['kind'], an['from'], an['to'], an['title'][:50]) for an in res['anomalies'][:6]])
    return res


try:
    days, _ = spans.days_sosreport(WORK)
    hours, _ = spans.hours_sosreport(WORK)
    r = examine('149 days from 03:17', days, None, None, 86400, '2026-06-01T00:00:00', [('nfs', '2026-08-10T00:00:00'), ('Failed password', '2026-09-20T00:00:00')])
    check("149 days from 03:17: 150 bars, the first with the 42 lines from 03:17 to midnight, the last with the 6 before 03:17", len(bars(r)) == 150 and bars(r)[0]['n'] == 42 and bars(r)[-1]['n'] == 6, (len(bars(r)), bars(r)[0], bars(r)[-1]))
    examine('ten days', hours, None, None, 3600, '2026-10-12T00:00:00', [('nfs', '2026-10-14T10:00:00'), ('Failed password', '2026-10-17T23:00:00')])
    examine('one day (2026-10-14)', hours, '2026-10-14T00:00', '2026-10-14T23:59', 600, '2026-10-14T00:00:00', [('nfs', '2026-10-14T10:20:00'), ('nfs', '2026-10-14T10:30:00')])
    examine('From 10:07, To 11:59', hours, '2026-10-14T10:07', '2026-10-14T11:59', 60, '2026-10-14T10:07:00', [('nfs', '2026-10-14T10:20:00')])
    r = examine('From 10:07 over four days', hours, '2026-10-14T10:07', '2026-10-17T23:59', 1800, '2026-10-14T10:00:00', [('Failed password', '2026-10-17T23:00:00'), ('Error spike', '2026-10-17T23:30:00')])
    check("From 10:07 over four days: the first bar (10:00 - 10:30) holds the lines from 10:07 only - 23 and 300 of the burst", bars(r)[0]['n'] == 323 and bars(r)[1]['n'] == 330, bars(r)[:2])
finally:
    shutil.rmtree(WORK, ignore_errors=True)

print("\nAll checks passed" if not FAILED else f"\n{FAILED} check(s) failed")
sys.exit(1 if FAILED else 0)
