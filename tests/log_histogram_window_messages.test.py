#!/usr/bin/env python3
"""Histogram: the Window tag of a bar counts the bar's messages and sources (backend/parsers/log_histogram.py
WindowIndex / window(), backend/log_viewer.py /log_histogram_window).

A click on a bar of "Lines per time bucket" tagged the Anomalies with the bar's interval; the Messages and the
Busiest sources stayed those of the whole log. The bar says "errors: 149, warnings: 69, info: 240, other: 33": under
the tag the Messages are now the bar's messages with their lines counted inside it, and the sources the bar's
sources - so that the next bar, clicked, shows what changed.

The result of an analysis carries the thousand most frequent messages of the WHOLE log, with whole-log counts: a
bar's messages cannot be read from it. The analysis keeps an index instead (per bar, every template with a line in
it: the count, the first and the last minute) next to its cached result, and /log_histogram_window answers a window
from it: nothing is estimated, no file is read again.

  - the engine over SYNTHETIC journals (tests/fixtures/diagnostics-mock/mock_histogram_spans.py levels_sosreport:
    a service that states its level, two adjacent hours that differ, an hour to midnight, two empty hours; the 149
    days and the ten days of the bar-window test; mock_log_anomalies.py: a busy journal and a must-gather's
    container logs): for EVERY bar of every analysis the window's lines and lines by level are the bar's own
    numbers, its messages add up to them, its sources add up to them - and the lines per source are those of the
    journal itself, counted here;
  - the two adjacent hours: 14 / 6 / 120 / 30 and 149 / 69 / 240 / 33, the message of 14 lines in one is the one of
    149 in the next, a message of the second hour alone is in no other; a row's count, first and last are inside
    the window, its total the whole log's, its Log Viewer link the window's; the sources are ranked by the window;
  - bars of a day, of an hour, of 10 minutes and of a minute (a From time at :07); the hour that ends at midnight;
    an empty bar; a window of two bars is their sum;
  - a bar's messages are not limited to the result's most frequent (max_templates_shown made small);
  - the route: the result names itself ("id"), the window is answered from the kept index (and after the result
    came from the cache), the validation, an analysis the cache no longer holds (410), the index leaves the cache
    with its analysis and is never in the result; the frame's allowlist.
Run with the backend venv's Python: backend/venv/bin/python tests/log_histogram_window_messages.test.py
"""
import contextlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
from collections import Counter
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)
sys.path.insert(0, os.path.join(HERE, "fixtures", "diagnostics-mock"))

from flask import Flask  # noqa: E402
import log_viewer as routes  # noqa: E402
import mock_histogram_spans as spans  # noqa: E402
import mock_log_anomalies as mla  # noqa: E402
from parsers import log_histogram as eng  # noqa: E402
from parsers import log_window  # noqa: E402
from parsers.sosreport import log_histogram as sosh  # noqa: E402
from parsers.mustgather import log_histogram as mgh  # noqa: E402

FAILED = 0


def check(name, ok, info=""):
    global FAILED
    print(f"{'PASS' if ok else 'FAIL'}: {name}" + (f" | {str(info)[:900]}" if not ok and info else ""))
    if not ok:
        FAILED += 1


def quiet(fn, *a, **k):
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*a, **k)


def analyse(adapter, root, start=None, end=None):
    page = quiet(adapter.parse, root)
    srcs, err = quiet(adapter.sources_for, root, [s["path"] for s in page["available_logs"] if s["checked"]])
    assert not err, err
    a, b = log_window.parse(start, end)
    keep = {}
    res = eng.analyse(eng.plan_items(srcs, a, b, workers=1), a, b, workers=1, keep=keep)
    return res, keep.get('index')


def bars(res):
    return [b for b in res['timeline']['buckets'] if not b['gap']]


def minute(iso):
    return eng.minute_of(datetime.fromisoformat(iso))


def window_of(res, index, t, bars_n=1):
    """The window of the bar that starts at t (and the bars_n - 1 after it): what a click on it asks for."""
    a = datetime.fromisoformat(t)
    b = a + timedelta(seconds=res['timeline']['step_seconds'] * bars_n)
    return eng.window(index, eng.minute_of(a), eng.minute_of(b))


def journal_lines(root):
    """(time, process) of every line of a fixture's journal, read here (the year is the fixture's)."""
    out = []
    year = os.path.basename(root).split('-')[3]
    with open(os.path.join(root, 'sos_commands', 'logs', 'journalctl_--no-pager'), encoding='utf-8') as f:
        for line in f:
            if line.startswith('--'):
                continue
            m = re.match(r'(\w{3} [ \d]\d \d\d:\d\d:\d\d) \S+ ([^\[:\s]+)(?:\[\d+\])?: (.*)', line)
            out.append((datetime.strptime(year + ' ' + m.group(1), '%Y %b %d %H:%M:%S'), m.group(2), m.group(3)))
    return out


LEVELS = ('critical', 'error', 'warning', 'info', 'debug', 'other')


def every_bar(name, res, index, truth=None, start=None, end=None):
    """Every bar of an analysis: the window's numbers are the bar's, its messages and its sources add up to them;
    with `truth` (the journal's own lines) the lines per source are the journal's."""
    step = res['timeline']['step_seconds']
    bs = bars(res)
    wrong, sums, inside, srcs = [], [], [], []
    total = 0
    for b in bs:
        w = window_of(res, index, b['t'])
        total += w['n']
        if w['n'] != b['n'] or any(w['levels'][s] != b[s] for s in LEVELS) or w['bars'] != 1:
            wrong.append((b['t'], b['n'], w['n'], w['levels']))
        # (these fixtures' bars hold fewer messages and sources than the lists show: nothing is cut)
        if sum(t['count'] for t in w['templates']) != b['n'] or len(w['templates']) != w['template_count'] \
                or sum(g['count'] for g in w['groups']) != b['n'] or sum(g['errors'] for g in w['groups']) != b['critical'] + b['error'] or len(w['groups']) != w['group_count']:
            sums.append((b['t'], b['n'], sum(t['count'] for t in w['templates']), sum(g['count'] for g in w['groups'])))
        lo, hi = b['t'][:16], (datetime.fromisoformat(b['t']) + timedelta(seconds=step)).strftime('%Y-%m-%dT%H:%M')
        if any(not (lo <= t['first'] <= t['last'] < hi) or t['count'] > t['total'] or t['count'] < 1 or f'from={lo}&to={hi}' not in t['link'] for t in w['templates']):
            inside.append(b['t'])
        if [g['count'] for g in w['groups']] != sorted((g['count'] for g in w['groups']), reverse=True) or [t['count'] for t in w['templates']] != sorted((t['count'] for t in w['templates']), reverse=True):
            inside.append(b['t'] + ' (order)')
        if truth is not None:
            t0 = datetime.fromisoformat(b['t'])
            want = Counter(proc for t, proc, _ in truth if t0 <= t < t0 + timedelta(seconds=step) and (start is None or t >= start) and (end is None or t <= end))
            if want != Counter({g['name']: g['count'] for g in w['groups']}):
                srcs.append((b['t'], dict(want), w['groups']))
    check(f"{name}: for every one of the {len(bs)} bars the window's lines and its lines by level are the bar's own numbers", not wrong and total == res['stats']['matched'], (wrong[:3], total, res['stats']['matched']))
    check(f"{name}: ... the window's messages add up to the bar's lines, and so do its sources (their error lines to the bar's errors)", not sums, sums[:3])
    check(f"{name}: ... every message's first and last line are inside its bar, its count at most its total, its Log Viewer link the bar's from / to; the busiest first", not inside, inside[:5])
    if truth is not None:
        check(f"{name}: ... and the lines per source are the journal's own lines in the bar, counted here", not srcs, srcs[:2])


WORK = tempfile.mkdtemp(prefix="log-histogram-window-messages-")
try:
    # ---------------------------------------------------------------- the hours of a service that states its level
    root, plants = spans.levels_sosreport(WORK)
    truth = journal_lines(root)
    res, index = analyse(sosh, root)
    check("ten days of a line every two minutes: counted by the hour, and the analysis leaves its index (never in the result)",
          res['timeline']['step_seconds'] == 3600 and len(bars(res)) == 240 and isinstance(index, eng.WindowIndex) and 'index' not in res and json.dumps(res) is not None, (res['timeline']['step_seconds'], len(bars(res))))
    every_bar('ten days by the hour', res, index, truth)

    A, B = window_of(res, index, '2026-11-06T14:00:00'), window_of(res, index, '2026-11-06T15:00:00')

    def by_text(w, piece):
        hit = [t for t in w['templates'] if piece in t['template']]
        return hit[0] if len(hit) == 1 else None

    def shown(w):   # the four numbers of the bar's tooltip, and of the Messages' line
        lv = w['levels']
        return (lv['critical'] + lv['error'], lv['warning'], lv['info'], lv['debug'] + lv['other'])

    # the plants' own numbers, per hour and level (the routine lines state no level: 30 an hour, 'other')
    def planted(at, level):
        return sum(p['count'] for p in plants if p['from'] <= at < p['to'] and p['level'] == level)

    a_t, b_t = datetime(2026, 11, 6, 14, 30), datetime(2026, 11, 6, 15, 21)
    check("the hour from 14:00: errors 14, warnings 6, info 120, other 30 - the plants' own numbers and the 30 routine lines", shown(A) == (14, 6, 120, 30) == (planted(a_t, 'error'), planted(a_t, 'warning'), planted(a_t, 'info'), 30) and A['n'] == 170, (shown(A), A['n']))
    check("the hour from 15:00, the next bar: errors 149, warnings 69, info 240, other 33", shown(B) == (149, 69, 240, 33) == (planted(b_t, 'error'), planted(b_t, 'warning'), planted(b_t, 'info'), 30 + planted(b_t, 'other')) and B['n'] == 491, (shown(B), B['n']))
    ea, eb = by_text(A, 'database connection refused'), by_text(B, 'database connection refused')
    check("the same message in both: 14 lines in the first hour, 149 in the next - and 163 in the whole log, which is what the result's own row says",
          ea and eb and (ea['count'], eb['count']) == (14, 149) and ea['total'] == eb['total'] == 163 and ea['id'] == eb['id'] and ea['severity'] == 'error' and ea['group'] == 'appd'
          and [t['count'] for t in res['templates'] if t['id'] == ea['id']] == [163], (ea, eb))
    check("a row's first and last are its first and last line INSIDE the window, the sample its first line of the whole analysis",
          ea['first'] == '2026-11-06T14:00' and ea['last'] < '2026-11-06T15:00' and eb['first'] == '2026-11-06T15:00' and eb['last'] == '2026-11-06T15:59' and ea['sample'] == eb['sample'] and 'Nov  6 14:00:01' in ea['sample'], (ea['first'], ea['last'], eb['first'], eb['last'], ea['sample']))
    oom = by_text(B, 'Out of memory')
    check("a message of the second hour alone (3 kernel lines) is listed there, with all its lines, and in no other bar", oom and oom['count'] == oom['total'] == 3 and oom['group'] == 'kernel' and by_text(A, 'Out of memory') is None
          and sum(1 for b in bars(res) if by_text(window_of(res, index, b['t']), 'Out of memory')) == 1, oom)
    check("the first hour lists 7 messages of 5 sources, the next 8 of 6 (the kernel)", (A['template_count'], A['group_count'], B['template_count'], B['group_count']) == (7, 5, 8, 6), (A['template_count'], A['group_count'], B['template_count'], B['group_count']))
    check("the sources are ranked by their lines in the window: appd first with 140 (14 errors), then 458 (149 errors) - in the whole log it is the fifth",
          (A['groups'][0]['name'], A['groups'][0]['count'], A['groups'][0]['errors']) == ('appd', 140, 14) and (B['groups'][0]['count'], B['groups'][0]['errors']) == (458, 149)
          and [g['name'] for g in res['groups']].index('appd') == 4 and B['groups'][-1] == {'name': 'kernel', 'key': 'kernel', 'count': 3, 'errors': 0}, (A['groups'], B['groups'][-1], [g['name'] for g in res['groups']]))
    check("a row's Log Viewer link is its sources at the bar's interval, the end exclusive", 'from=2026-11-06T15:00&to=2026-11-06T16:00&q=' in eb['link'] and eb['link'].startswith('sources='), eb['link'])

    M = window_of(res, index, '2026-11-06T23:00:00')
    wm = by_text(M, 'slow query')
    check("the hour that ends at midnight (23:00): warnings 30, other 30; the window and the rows' links end on the next day at 00:00, no line of the next day is counted",
          shown(M) == (0, 30, 0, 30) and M['from'] == '2026-11-06T23:00' and M['to'] == '2026-11-07T00:00' and wm and wm['count'] == 30 and wm['total'] == 105 and wm['last'] < '2026-11-07T00:00'
          and 'from=2026-11-06T23:00&to=2026-11-07T00:00' in wm['link'], (shown(M), M['from'], M['to'], wm))
    Q = window_of(res, index, '2026-11-08T03:00:00')
    check("an empty bar (03:00 of a quiet night, inside the capture): no line, no message, no source",
          [b['n'] for b in bars(res) if b['t'] in ('2026-11-08T03:00:00', '2026-11-08T04:00:00')] == [0, 0] and Q['n'] == 0 and Q['templates'] == [] and Q['groups'] == [] and Q['template_count'] == 0 and Q['group_count'] == 0 and Q['bars'] == 1 and not any(Q['levels'].values()), Q)
    AB = window_of(res, index, '2026-11-06T14:00:00', bars_n=2)
    check("a window of two bars is their sum (661 lines; the message of 14 and 149 has 163, from 14:00 to 15:59)", AB['bars'] == 2 and AB['n'] == 661 and shown(AB) == (163, 75, 360, 63) and by_text(AB, 'database connection refused')['count'] == 163
          and by_text(AB, 'database connection refused')['first'] == '2026-11-06T14:00' and by_text(AB, 'database connection refused')['last'] == '2026-11-06T15:59' and 'to=2026-11-06T16:00' in AB['templates'][0]['link'], (AB['n'], shown(AB)))
    out = eng.window(index, minute('2027-01-01T00:00'), minute('2027-01-01T01:00'))
    check("a window outside the analysis: nothing, and no error", out['bars'] == 0 and out['n'] == 0 and out['templates'] == [] and out['groups'] == [], out)

    # a bar's messages are every template's, not the result's most frequent
    was = eng.LIMITS['max_templates_shown']
    eng.LIMITS['max_templates_shown'] = 3
    try:
        small, sindex = analyse(sosh, root)
        sb = window_of(small, sindex, '2026-11-06T15:00:00')
        top = {t['template'] for t in small['templates']}
        check("with a result of the 3 most frequent messages of the whole log (routine lines), the bar still lists ITS 3 most frequent - the service's, none of them in the result - of its 8, and its lines by level are whole",
              len(small['templates']) == 3 and [t['count'] for t in sb['templates']] == [240, 149, 69] and not ({t['template'] for t in sb['templates']} & top) and sb['template_count'] == 8 and sb['n'] == 491 and shown(sb) == (149, 69, 240, 33)
              and sum(g['count'] for g in sb['groups']) == 491, ([t['count'] for t in sb['templates']], sb['template_count'], shown(sb)))
    finally:
        eng.LIMITS['max_templates_shown'] = was

    # ---------------------------------------------------------------- bars of a day, of 10 minutes, of a minute
    days, _ = spans.days_sosreport(WORK)
    dres, dindex = analyse(sosh, days)
    dtruth = journal_lines(days)
    every_bar('149 days by the day', dres, dindex, dtruth)
    d1, d2, d3 = (window_of(dres, dindex, t) for t in ('2026-08-09T00:00:00', '2026-08-10T00:00:00', '2026-06-01T00:00:00'))
    nfs = [t for t in d2['templates'] if 'nfs' in t['template']]
    check("a bar of a day: 2026-08-10 holds 408 lines - the 360 of the burst (all of that message's lines, 09:00 to 14:59) and 12 of each routine source; the day before 48, no burst; the first day the 42 from 03:17",
          dres['timeline']['step_seconds'] == 86400 and d2['n'] == 408 and len(nfs) == 1 and nfs[0]['count'] == nfs[0]['total'] == 360 and nfs[0]['first'] == '2026-08-10T09:00' and nfs[0]['last'] == '2026-08-10T14:59'
          and d2['groups'][0] == {'name': 'kernel', 'key': 'kernel', 'count': 360, 'errors': 0} and [g['count'] for g in d2['groups'][1:]] == [12, 12, 12, 12]
          and d1['n'] == 48 and not [t for t in d1['templates'] if 'nfs' in t['template']] and d1['group_count'] == 4
          and d3['n'] == 42 and min(t['first'] for t in d3['templates']) == '2026-06-01T03:17' and 'from=2026-08-10T00:00&to=2026-08-11T00:00' in nfs[0]['link'], (d2['n'], nfs, d2['groups'], d1['n'], d3['n']))

    hours, _ = spans.hours_sosreport(WORK)
    htruth = journal_lines(hours)
    for name, start, end, step in (('one day in bars of 10 minutes', '2026-10-14T00:00', '2026-10-14T23:59', 600), ('From 10:07, To 11:59, in bars of a minute', '2026-10-14T10:07', '2026-10-14T11:59', 60),
                                   ('From 10:07 over four days, in bars of 30 minutes', '2026-10-14T10:07', '2026-10-17T23:59', 1800)):
        hres, hindex = analyse(sosh, hours, start, end)
        a, b = log_window.parse(start, end)
        check(f"{name}: the step is {step} s", hres['timeline']['step_seconds'] == step, hres['timeline']['step_seconds'])
        every_bar(name, hres, hindex, htruth, a, b)
        if step == 60:
            w = window_of(hres, hindex, '2026-10-14T10:20:00')
            check("a bar of a minute (10:20 - 10:21): the 30 lines of the burst (2 s apart) and the minute's own line, first and last in that minute",
                  w['n'] == 31 and w['templates'][0]['count'] == 30 and 'nfs' in w['templates'][0]['template'] and w['templates'][0]['first'] == w['templates'][0]['last'] == '2026-10-14T10:20' and w['to'] == '2026-10-14T10:21', (w['n'], w['templates'][:1]))
        if step == 1800:
            w = window_of(hres, hindex, '2026-10-14T10:00:00')
            check("the first bar of a window that starts at 10:07 (10:00 - 10:30): the lines from 10:07 only - 323, the earliest at 10:07", w['n'] == 323 and min(t['first'] for t in w['templates']) == '2026-10-14T10:07', (w['n'], [t['first'] for t in w['templates']]))
            w = window_of(hres, hindex, '2026-10-17T23:30:00')
            check("its last bar (23:30 to midnight of the next day): the failed logins of that half hour, to 2026-10-18T00:00", w['to'] == '2026-10-18T00:00' and any('Failed password' in t['template'] and t['count'] == 240 for t in w['templates']), (w['to'], [(t['count'], t['template'][:30]) for t in w['templates']]))

    # ---------------------------------------------------------------- a clock that was never set
    unset = os.path.join(WORK, 'unset-clock.log')
    with open(unset, 'w', encoding='utf-8') as f:
        t = datetime(1969, 12, 31, 23, 40)
        for i in range(240):          # ten seconds apart, across the first midnight of 1970
            f.write(f"{t.strftime('%Y-%m-%dT%H:%M:%S')}Z example-agent: heartbeat {i} from 192.0.2.{i % 9}\n")
            t += timedelta(seconds=10)
    keep = {}
    ures = eng.analyse(eng.plan_items([{'path': unset, 'size': os.path.getsize(unset), 'kind': 'auto', 'label': 'unset-clock.log', 'link': 'unset-clock.log'}], workers=1), workers=1, keep=keep)
    every_bar('a log whose clock was never set (1969-12-31 23:40 to 1970-01-01 00:19: minutes before the epoch)', ures, keep['index'])
    uw = window_of(ures, keep['index'], '1969-12-31T23:59:00')
    check("... its last minute of 1969: 6 lines, to 1970-01-01T00:00", ures['stats']['matched'] == 240 and ures['timeline']['step_seconds'] == 60 and uw['n'] == 6 and uw['to'] == '1970-01-01T00:00' and uw['templates'][0]['first'] == '1969-12-31T23:59', (ures['stats']['matched'], ures['timeline']['step_seconds'], uw['n'], uw['to']))

    # ---------------------------------------------------------------- a busy journal, a must-gather's container logs
    busy, _ = mla.planted_sosreport(WORK, per_minute=20, name='sosreport-node-01-2026-10-12-busy')
    bres, bindex = analyse(sosh, busy)
    every_bar(f"a busy journal ({bres['stats']['matched']:,} lines, {bres['stats']['templates']} templates, similar ones folded)", bres, bindex)
    mg, _ = mla.planted_mustgather(WORK, pods=6, lines_per_pod=1500)
    mres, mindex = analyse(mgh, mg)
    every_bar(f"a must-gather's container logs ({mres['stats']['matched']:,} lines of {mres['stats']['files']} logs)", mres, mindex)
    mw = max((window_of(mres, mindex, b['t']) for b in bars(mres)), key=lambda w: w['n'])
    check("must-gather: a bar's sources are its containers, named as the result names them", mw['groups'] and {g['name'] for g in mw['groups']} <= set(mres['group_names']), mw['groups'][:3])

    # ---------------------------------------------------------------- the route
    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(routes.log_viewer)
    app.secret_key = "log-histogram-window-test"
    c = app.test_client()
    journal = os.path.join(root, "sos_commands", "logs", "journalctl_--no-pager")

    def stream(body):
        r = quiet(c.post, "/log_histogram_stream", json=body)
        ev = [json.loads(b[6:]) for b in r.get_data(as_text=True).split("\n\n") if b.startswith("data: ")]
        return ev[-1].get("result") if ev else None

    def win(body):
        r = c.post("/log_histogram_window", json=body)
        return r.status_code, r.get_json()

    routes.parsed_cache.clear()
    base = {"directory": root, "report_type": "sosreport", "paths": [journal]}
    got = stream(base)
    aid = got and got.get("id")
    check("the stream's result names itself: an id of 24 hex digits; nothing of the index is in it", isinstance(aid, str) and re.fullmatch(r"[0-9a-f]{24}", aid) and 'index' not in got, list(got or {}))
    status, w = win({"directory": root, "id": aid, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"})
    bar_b = [b for b in got["timeline"]["buckets"] if b["t"] == "2026-11-06T15:00:00"][0]
    check("/log_histogram_window: the bar from 15:00 of that analysis - the engine's window, its numbers the bar's (149 / 69 / 240 / 33)", status == 200 and w == json.loads(json.dumps(B)) and all(w["levels"][s] == bar_b[s] for s in LEVELS) and w["n"] == bar_b["n"] == 491, (status, str(w)[:300]))
    again = stream(base)
    status2, w2 = win({"directory": root, "id": again and again.get("id"), "from": "2026-11-06T14:00", "to": "2026-11-06T15:00"})
    check("the same analysis from the cache keeps its id, and its bars are still answered", again and again.get("cached") is True and again["id"] == aid and status2 == 200 and w2["n"] == 170 and w2 == json.loads(json.dumps(A)), (again and again.get("cached"), status2))
    bad = [win(b) for b in (
        {"directory": root, "id": aid, "from": "2026-11-06T15:00"},
        {"directory": root, "id": aid, "from": "2026-11-06 15:00", "to": "2026-11-06T16:00"},
        {"directory": root, "id": aid, "from": "2026-11-06T16:00", "to": "2026-11-06T16:00"},
        {"directory": root, "id": aid, "from": "2026-11-06T16:00", "to": "2026-11-06T15:00"},
        {"directory": root, "id": aid, "from": 5, "to": ["2026-11-06T16:00"]},
        {"directory": root, "id": "../" + aid, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"},
        {"directory": root, "id": None, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"},
        {"directory": os.path.join(WORK, "missing"), "id": aid, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"},
        {"id": aid, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"})]
    check("the validation: a missing or malformed from / to, an end not after the start, an id that is no id, a missing directory are 400s with a sentence", [b[0] for b in bad] == [400] * 9 and all(isinstance(b[1].get("error"), str) for b in bad), [(b[0], b[1]) for b in bad])
    gone = win({"directory": root, "id": "0" * 24, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"})
    other = win({"directory": days, "id": aid, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"})
    check("an analysis the cache does not hold answers 410 \"expired\" with what to do - also the id of another report's analysis", gone[0] == 410 and gone[1].get("expired") is True and "Analyze again" in gone[1]["error"] and other[0] == 410, (gone, other))

    def keys(kind):
        return [k for k in routes.parsed_cache if k.startswith(f"{root}:{kind}:")]

    ids = [aid]
    for day in range(2, 2 + routes.HISTOGRAM_CACHE_PER_REPORT):
        r = stream(dict(base, start=f"2026-11-{day:02d}T00:00", end=f"2026-11-{day:02d}T23:59"))
        ids.append(r["id"])
    old = win({"directory": root, "id": aid, "from": "2026-11-06T15:00", "to": "2026-11-06T16:00"})
    new = win({"directory": root, "id": ids[-1], "from": "2026-11-07T10:00", "to": "2026-11-07T10:10"})
    check(f"the cache keeps {routes.HISTOGRAM_CACHE_PER_REPORT} analyses of a report: the oldest one's index left with it (410), every kept analysis has its index, the newest answers",
          len(set(ids)) == len(ids) and old[0] == 410 and new[0] == 200 and new[1]["n"] == 5 and len(keys("log_histogram")) == routes.HISTOGRAM_CACHE_PER_REPORT
          and sorted(k.rsplit(":", 1)[1] for k in keys("log_histogram")) == sorted(k.rsplit(":", 1)[1] for k in keys("log_histogram_index")) == sorted(ids[1:]), (old[0], new, len(keys("log_histogram")), len(keys("log_histogram_index"))))
    quiet(c.post, "/get_tabs", json={"report_type": "sosreport", "directory": days})
    check("another report opened: the analyses and their indexes of the one before are dropped", not keys("log_histogram") and not keys("log_histogram_index"), list(routes.parsed_cache)[:4])

    page_jsx = open(os.path.join(REPO, "src", "components", "DiagnosticsPage.jsx"), encoding="utf-8").read()
    check("the frame may ask for /log_histogram_window (the one-shot allowlist, not the streams')", "'/log_histogram_window'" in page_jsx.split("DIAGNOSTICS_API_ALLOWLIST = new Set(")[1].split(")")[0]
          and "log_histogram_window" not in page_jsx.split("DIAGNOSTICS_API_STREAM_ALLOWLIST = new Set(")[1].split(")")[0])
finally:
    shutil.rmtree(WORK, ignore_errors=True)

print("\nAll checks passed" if not FAILED else f"\n{FAILED} check(s) failed")
sys.exit(1 if FAILED else 0)
