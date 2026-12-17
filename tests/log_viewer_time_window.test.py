#!/usr/bin/env python3
"""
The Log Viewer's date range takes a time of day: From / To are a date with an optional HH:MM or HH:MM:SS, so a
day with more rows than the viewer's limit can be read around the moment needed (2026-10-20 14:00 to 14:30).

THE RULE (backend/parsers/log_window.py), the same in every reader that filters by time:
  - both ends are inclusive;
  - a From without a time is the start of its day, a To without one the end of its day (today's behaviour);
  - a To covers the whole of the last unit it states: 14:30 through 14:30:59.999999, 14:30:15 through
    14:30:15.999999 (so the page's whole-day "23:59" no longer drops the day's last 59 seconds);
  - no time zone: a line's time is the clock the line writes (a zone on it is dropped, not converted), and the
    window is compared with that.

Checked here: the rule itself; the streamed sosreport load and the range endpoint (routes and parsers) over a
journal (binary search), a syslog-style file with zoned ISO stamps and an audit log; the must-gather search; the
Histogram's engine and route; what is refused.

Run: backend/venv/bin/python tests/log_viewer_time_window.test.py
"""
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
BACKEND = os.path.join(REPO, 'backend')
sys.path.insert(0, BACKEND)

from flask import Flask  # noqa: E402
import log_viewer as lv_routes  # noqa: E402
from parsers import log_histogram as eng  # noqa: E402
from parsers import log_window as lw  # noqa: E402
from parsers.mustgather import log_viewer as mg  # noqa: E402
from parsers.sosreport import log_viewer as sos  # noqa: E402

failed = 0


def check(name, passed, detail=''):
    global failed
    print(f"{'PASS' if passed else 'FAIL'}: {name}{(' | ' + str(detail)[:600]) if detail and not passed else ''}")
    if not passed:
        failed += 1


def quiet(fn, *a, **k):
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*a, **k)


# ---------------------------------------------------------------- the rule
D = datetime
check("From: no time is the start of the day, HH:MM and HH:MM:SS are that instant",
      lw.start_of("2026-10-20") == D(2026, 10, 20) and lw.start_of("2026-10-20T14:00") == D(2026, 10, 20, 14, 0)
      and lw.start_of("2026-10-20T14:00:15") == D(2026, 10, 20, 14, 0, 15) and lw.start_of("2026-10-20 14:00:15.5") == D(2026, 10, 20, 14, 0, 15, 500000))
check("To: no time is the end of the day, HH:MM the end of the minute, HH:MM:SS the end of the second, a fraction the instant",
      lw.end_of("2026-10-20") == D(2026, 10, 20, 23, 59, 59, 999999) and lw.end_of("2026-10-20T14:30") == D(2026, 10, 20, 14, 30, 59, 999999)
      and lw.end_of("2026-10-20T14:30:15") == D(2026, 10, 20, 14, 30, 15, 999999) and lw.end_of("2026-10-20T14:30:15.25") == D(2026, 10, 20, 14, 30, 15, 250000),
      (lw.end_of("2026-10-20"), lw.end_of("2026-10-20T14:30")))
check("the page's whole day (00:00 to 23:59) is the day to its last microsecond", lw.parse("2026-10-20T00:00", "2026-10-20T23:59") == (D(2026, 10, 20), D(2026, 10, 20, 23, 59, 59, 999999)))
check("a zone on a value is dropped, never converted (the times are the logs' own clock)",
      lw.start_of("2026-10-20T14:00:00Z") == D(2026, 10, 20, 14) and lw.start_of("2026-10-20T14:00+02:00") == D(2026, 10, 20, 14) and lw.end_of("2026-10-20T14:30-0500") == D(2026, 10, 20, 14, 30, 59, 999999))
check("what is no date and time is None; a datetime passes through",
      all(lw.start_of(v) is None and lw.end_of(v) is None for v in ("", None, "yesterday", "2026-13-01", "2026-10-20T25:00", "2026-10-20T14", "2026-10-20T14:60", 20261020, ["2026-10-20"]))
      and lw.end_of(D(2026, 10, 20, 14, 30)) == D(2026, 10, 20, 14, 30))


def raises(*a):
    try:
        lw.parse(*a)
    except lw.InvalidWindow as e:
        return str(e)
    return None


check("parse(): an open end stays open; a bad value and an end before its start are InvalidWindow",
      lw.parse(None, "") == (None, None) and lw.parse("2026-10-20", None) == (D(2026, 10, 20), None)
      and "start" in (raises("nope", "2026-10-20") or "") and "end" in (raises("2026-10-20", "nope") or "") and raises("2026-10-20T14:30", "2026-10-20T14:29") == "the end is before the start"
      and raises("2026-10-20T14:30", "2026-10-20T14:30") is None)

# ---------------------------------------------------------------- a sosreport: a journal, a zoned syslog file, an audit log
WORK = tempfile.mkdtemp(prefix="lv-time-window-")
SOS = os.path.join(WORK, "sosreport-web-01-2026-10-21-abcdef")
os.makedirs(os.path.join(SOS, "sos_commands", "logs"))
os.makedirs(os.path.join(SOS, "var", "log", "audit"))
with open(os.path.join(SOS, "date"), "w") as f:
    f.write("Wed Oct 21 08:00:00 UTC 2026\n")

# one line every 10 seconds over Oct 19 - Oct 20 (no year, no zone: the host's clock), plus lines with micros around
# the boundaries the checks cut at
JOURNAL = os.path.join(SOS, "sos_commands", "logs", "journalctl_--no-pager")
STAMPS = []
with open(JOURNAL, "w") as f:
    f.write("-- Logs begin at Mon 2026-10-19 00:00:00 UTC. --\n")
    n = 0
    for day in (19, 20):
        for sec in range(0, 86400, 10):
            h, m, s = sec // 3600, (sec // 60) % 60, sec % 60
            extra = []
            if day == 20 and (h, m, s) == (14, 30, 10):
                extra = ["Oct 20 14:30:15.250000 web-01 app[7]: a line with micros inside the second",
                         "Oct 20 14:30:15.999999 web-01 app[7]: the last microsecond of the second"]
            if day == 20 and (h, m, s) == (23, 59, 50):
                extra = ["Oct 20 23:59:59.999999 web-01 app[7]: the day's last microsecond"]
            f.write(f"Oct {day} {h:02d}:{m:02d}:{s:02d} web-01 app[{100 + n % 9}]: entry {n} {'x' * (n % 17)}\n")
            STAMPS.append(D(2026, 10, day, h, m, s))
            n += 1
            for line in extra:
                f.write(line + "\n")
                STAMPS.append(D.strptime("2026 " + line[:22], "%Y %b %d %H:%M:%S.%f"))

# a syslog-style file whose stamps carry a zone (+0200): the clock time as written is what counts
ZONED = os.path.join(SOS, "var", "log", "messages")
with open(ZONED, "w") as f:
    for minute in range(0, 60):
        f.write(f"2026-10-20T14:{minute:02d}:30+0200 web-01 svc[5]: zoned {minute}\n")

# the audit log: epoch stamps (msg=audit(<epoch>.mmm:serial))
AUDIT = os.path.join(SOS, "var", "log", "audit", "audit.log")


def journal(start, end, **kw):
    out = []
    for chunk in quiet(lambda: list(sos.parse_date_range_stream(SOS, start, end, [JOURNAL], **kw))):
        out.extend(chunk.get("entries") or [])
    return out


def within(a, b):
    return [t for t in STAMPS if a <= t <= b]


def times(rows):
    return [D.fromisoformat(r["timestamp_obj"]) for r in rows]


rows = journal("2026-10-20T14:00", "2026-10-20T14:30")
want = within(D(2026, 10, 20, 14, 0), D(2026, 10, 20, 14, 30, 59, 999999))
check(f"journal, 14:00 to 14:30 on one day: the {len(want)} lines from 14:00:00 through 14:30:59, both ends in",
      times(rows) == want and times(rows)[0] == D(2026, 10, 20, 14, 0, 0) and times(rows)[-1] == D(2026, 10, 20, 14, 30, 50) and len(want) == 6 * 31 + 2, (len(rows), len(want), rows[:1], rows[-1:]))
rows = journal("2026-10-20T14:00:10", "2026-10-20T14:00:40")
check("journal, seconds: 14:00:10 to 14:00:40 is the four lines at :10 :20 :30 :40", [t.second for t in times(rows)] == [10, 20, 30, 40] and all(t.minute == 0 and t.hour == 14 for t in times(rows)), rows)
rows = journal("2026-10-20T14:30:15", "2026-10-20T14:30:15")
check("journal, one second: From and To 14:30:15 hold the second's lines to its last microsecond (.250000 and .999999), nothing of :10 or :20",
      [r["timestamp_obj"] for r in rows] == ["2026-10-20T14:30:15.250000", "2026-10-20T14:30:15.999999"], rows)
rows = journal("2026-10-20T14:30:15.5", "2026-10-20T14:30:15.999999")
check("journal, a fraction is the instant: from .5 only the .999999 line", [r["timestamp_obj"] for r in rows] == ["2026-10-20T14:30:15.999999"], rows)
rows = journal("2026-10-20T14:30", "2026-10-20T14:30")
check("journal, one minute: From and To 14:30 are that minute whole (six lines and the two with micros)", len(rows) == 8 and all(t.hour == 14 and t.minute == 30 for t in times(rows)), rows)
day20 = within(D(2026, 10, 20), D(2026, 10, 20, 23, 59, 59, 999999))
rows = journal("2026-10-20", "2026-10-20")
check(f"journal, no time: the whole day, {len(day20)} lines, its last microsecond included", times(rows) == day20 and rows[-1]["timestamp_obj"] == "2026-10-20T23:59:59.999999", (len(rows), len(day20)))
rows = journal("2026-10-20T00:00", "2026-10-20T23:59")
check("journal, the page's whole day (00:00 to 23:59): the same lines - the last 59 seconds of the day are not dropped", times(rows) == day20, (len(rows), len(day20), rows[-1:]))
rows = journal("2026-10-19T23:59:50", "2026-10-20T00:00:10")
check("journal, across midnight: 23:59:50 to 00:00:10 is three lines over two days", [r["timestamp_obj"] for r in rows] == ["2026-10-19T23:59:50", "2026-10-20T00:00:00", "2026-10-20T00:00:10"], rows)
rows = journal("2026-10-19T14:00", "2026-10-20T14:30")
check("journal, two days with times: From 14:00 on the first day to To 14:30 on the last", times(rows) == within(D(2026, 10, 19, 14), D(2026, 10, 20, 14, 30, 59, 999999)), len(rows))
check("journal: a window with no line in it is empty (03:00:01 to 03:00:09)", journal("2026-10-20T03:00:01", "2026-10-20T03:00:09") == [])
big = journal("2026-10-20T14:00", "2026-10-20T14:30", workers=4)
check("journal: the worker-process read answers the same lines", times(big) == want, len(big))

# the range endpoint's parser (parse_date_range): the same window
res = quiet(sos.parse_date_range, SOS, "2026-10-20T14:00", "2026-10-20T14:30", [JOURNAL])
check("parse_date_range (the range endpoint): the same lines for 14:00 to 14:30", sorted(times(res["log_entries"])) == want, (len(res["log_entries"]), len(want)))

# a zone on the line is dropped, not converted: 14:10:30+0200 is 14:10:30
zoned = []
for chunk in quiet(lambda: list(sos.parse_date_range_stream(SOS, "2026-10-20T14:10", "2026-10-20T14:12:30", [ZONED]))):
    zoned.extend(chunk.get("entries") or [])
check("a line with a zone (14:10:30+0200) is filtered by the clock it writes: 14:10 to 14:12:30 is the lines of 14:10:30, 14:11:30 and 14:12:30 - nothing is shifted by the offset",
      [r["timestamp_obj"][:19] for r in zoned] == ["2026-10-20T14:10:30", "2026-10-20T14:11:30", "2026-10-20T14:12:30"], zoned)

# the audit log: its epoch stamps as the parser reads them; the window to the second over them
base = int(D(2026, 10, 20, 14, 0, 0).timestamp())
with open(AUDIT, "w") as f:
    for i in range(0, 120, 10):
        f.write(f'type=USER_LOGIN msg=audit({base + i}.{i:03d}:{500 + i}): pid=42 uid=0 auid=1000 ses=3 msg=\'op=login acct="exuser01" exe="/usr/sbin/sshd" hostname=192.0.2.10 addr=192.0.2.10 terminal=ssh res=success\'\n')
every = quiet(sos.parse_date_range, SOS, "2026-10-01", "2026-10-31", [AUDIT])["log_entries"]
all_t = sorted(times(every))
if len(all_t) == 12:
    a, b = all_t[2].replace(microsecond=0), all_t[5].replace(microsecond=0)
    got = quiet(sos.parse_date_range, SOS, a.isoformat(timespec="seconds"), b.isoformat(timespec="seconds"), [AUDIT])["log_entries"]
    check("the audit log: From and To to the second hold the four events from the third to the sixth (the To's second whole: its .050 is in)", sorted(times(got)) == all_t[2:6], [r["timestamp_obj"] for r in got])
else:
    check("the audit log's twelve events are read", False, len(all_t))

# ---------------------------------------------------------------- a log that is not in time order
# var/log/secure as joined rotations leave it: the newest part first, then the older ones, and inside a part two
# neighbouring lines swapped. The journal reader finds its byte range by binary search, which is right only for a
# log in time order: with From 10:00 and To 11:00 the viewer listed rows of 14:25 (the To "did not work"). Now a
# log out of order is read whole and every entry is checked against the window, whatever the range.
SECURE = os.path.join(SOS, "var", "log", "secure")
SEC_STAMPS = []
with open(SECURE, "w") as f:
    def part(day, first_hour, last_hour, step=20):
        lines = []
        for sec in range(first_hour * 3600, last_hour * 3600, step):
            h, m, x = sec // 3600, (sec // 60) % 60, sec % 60
            lines.append((D(2026, 10, day, h, m, x), f"Oct {day} {h:02d}:{m:02d}:{x:02d} web-01 sshd[{2000 + sec % 700}]: pam_unix(sshd:session): session opened for user user(uid=1000) by (uid=0)"))
        lines[5], lines[6] = lines[6], lines[5]   # two neighbours swapped
        return lines
    for t, line in part(20, 12, 24) + part(19, 0, 24) + part(20, 0, 12):
        f.write(line + "\n")
        SEC_STAMPS.append(t)


def secure(start, end, **kw):
    out = []
    for chunk in quiet(lambda: list(sos.parse_date_range_stream(SOS, start, end, [SECURE], **kw))):
        out.extend(chunk.get("entries") or [])
    return out


def sec_within(a, b):
    return sorted(t for t in SEC_STAMPS if a <= t <= b)


for label, a, b, lo, hi in (("From 10:00 To 11:00 over two days", "2026-10-19T10:00", "2026-10-20T11:00", D(2026, 10, 19, 10), D(2026, 10, 20, 11, 0, 59, 999999)),
                            ("From 11:30 To 12:30 on the day whose halves lie apart", "2026-10-20T11:30", "2026-10-20T12:30", D(2026, 10, 20, 11, 30), D(2026, 10, 20, 12, 30, 59, 999999)),
                            ("seconds", "2026-10-19T23:59:40", "2026-10-20T00:00:20", D(2026, 10, 19, 23, 59, 40), D(2026, 10, 20, 0, 0, 20, 999999))):
    got = secure(a, b)
    outside = [r["timestamp"] for r in got if not lo <= D.fromisoformat(r["timestamp_obj"]) <= hi]
    check(f"a log out of time order, {label}: no row before the From or after the To ({len(got)} rows)", len(got) > 0 and not outside, outside[:5])
    check(f"... and every line of the window is there ({len(sec_within(lo, hi))})", sorted(times(got)) == sec_within(lo, hi), (len(got), len(sec_within(lo, hi))))
got = [r["timestamp_obj"][:16] for r in secure("2026-10-19T10:00", "2026-10-20T11:00")]
check("From and To are the ends of the whole range (the first day's From to the last day's To), not a window on each day: Oct 19 15:00 is in, Oct 19 09:59 and Oct 20 14:25 are not",
      "2026-10-19T15:00" in got and "2026-10-19T09:59" not in got and "2026-10-20T14:25" not in got and "2026-10-20T11:00" in got and "2026-10-20T11:01" not in got)
want_sec = sec_within(D(2026, 10, 19, 10), D(2026, 10, 20, 11, 0, 59, 999999))
check("a log out of time order: the worker-process read answers the same rows", sorted(times(secure("2026-10-19T10:00", "2026-10-20T11:00", workers=2))) == want_sec)
check("a log out of time order: parse_date_range (the range endpoint) answers the same rows",
      sorted(times(quiet(sos.parse_date_range, SOS, "2026-10-19T10:00", "2026-10-20T11:00", [SECURE])["log_entries"])) == want_sec)
# a log over the size read serially: its order is checked at LOG_ORDER_PROBES places, its range read in worker processes
_min, _chunk = sos.LOG_PARALLEL_MIN_BYTES, sos.LOG_CHUNK_BYTES
sos.LOG_PARALLEL_MIN_BYTES, sos.LOG_CHUNK_BYTES = 64 << 10, 64 << 10
try:
    check("a large log with parts out of order (the order checked at places spread over it): read whole in worker processes, the same rows",
          os.path.getsize(SECURE) > sos.LOG_PARALLEL_MIN_BYTES and sorted(times(secure("2026-10-19T10:00", "2026-10-20T11:00", workers=2))) == want_sec)
    got = journal("2026-10-20T14:00", "2026-10-20T14:30", workers=2)
    check("a large log in time order is still found by its byte range: the same lines as before", times(got) == within(D(2026, 10, 20, 14), D(2026, 10, 20, 14, 30, 59, 999999)), len(got))
finally:
    sos.LOG_PARALLEL_MIN_BYTES, sos.LOG_CHUNK_BYTES = _min, _chunk
p = sos.JournalctlParser()
check("the time order of a log is told: the journal is in order, the joined secure is not",
      quiet(p._in_time_order, JOURNAL, os.path.getsize(JOURNAL), 2026, sos.JOURNAL_TS_RE) is True and quiet(p._in_time_order, SECURE, os.path.getsize(SECURE), 2026, sos.JOURNAL_TS_RE) is False)

# ---------------------------------------------------------------- the routes
app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(lv_routes.log_viewer)
app.secret_key = "time-window-test"
client = app.test_client()


def stream(start, end):
    res = client.post("/parse_log_viewer_stream", json={"directory": SOS, "start_date": start, "end_date": end, "log_paths": [JOURNAL]})
    if res.status_code != 200:
        return res.status_code, (res.get_json() or {}).get("error")
    chunks = [json.loads(line[6:]) for line in res.get_data(as_text=True).split("\n") if line.startswith("data: ")]
    return 200, [e for c in chunks for e in c.get("entries", [])]


status, got = quiet(stream, "2026-10-20T14:00", "2026-10-20T14:30")
check("/parse_log_viewer_stream: 14:00 to 14:30 streams the lines of the window only", status == 200 and times(got) == want, (status, len(got) if isinstance(got, list) else got))
status, got = quiet(stream, "2026-10-20T14:00:10", "2026-10-20T14:00:40")
check("/parse_log_viewer_stream: seconds are taken (four lines)", status == 200 and [t.second for t in times(got)] == [10, 20, 30, 40], got)
status, got = quiet(stream, "2026-10-20T00:00", "2026-10-20T23:59")
check("/parse_log_viewer_stream: the whole day as the page sends it holds the day's last line", status == 200 and times(got) == day20, (status, len(got) if isinstance(got, list) else got))
check("/parse_log_viewer_stream: a value that is no date and time, and an end before its start, are a 400 that says so",
      quiet(stream, "2026-10-20T14:00", "half past two")[0] == 400 and "end" in quiet(stream, "2026-10-20T14:00", "half past two")[1]
      and quiet(stream, "2026-10-20T25:00", "2026-10-20T14:30")[0] == 400 and quiet(stream, "2026-10-20T14:30", "2026-10-20T14:00") == (400, "the end is before the start"),
      (quiet(stream, "2026-10-20T14:00", "half past two"), quiet(stream, "2026-10-20T14:30", "2026-10-20T14:00")))
res = quiet(client.post, "/parse_log_viewer_range", json={"directory": SOS, "start_date": "2026-10-20T14:00", "end_date": "2026-10-20T14:30", "log_paths": [JOURNAL]})
check("/parse_log_viewer_range: the same window, the same lines", res.status_code == 200 and sorted(times(res.get_json()["data"]["log_entries"])) == want, res.status_code)
res = quiet(client.post, "/parse_log_viewer_range", json={"directory": SOS, "start_date": "2026-10-20T14:00", "end_date": "14:30", "log_paths": [JOURNAL]})
check("/parse_log_viewer_range: a time without its date is a 400", res.status_code == 400 and "end" in (res.get_json() or {}).get("error", ""), res.get_data(as_text=True)[:200])

# ---------------------------------------------------------------- the must-gather search
GATHER = os.path.join(WORK, "must-gather.local.5550001")
inner = os.path.join(GATHER, "quay-io-x-sha256-0000")
os.makedirs(os.path.join(inner, "host_service_logs", "masters"))
os.makedirs(os.path.join(inner, "namespaces", "example-app", "pods", "web-0", "web", "web", "logs"))
with open(os.path.join(GATHER, "timestamp"), "w") as f:
    f.write("2026-10-21 08:00:00.000000000 +0000 UTC m=+0.05\n")
HOSTLOG = os.path.join(inner, "host_service_logs", "masters", "kubelet_service.log")
with open(HOSTLOG, "w") as f:
    for sec in range(0, 3600, 10):
        f.write(f"Oct 20 14:{sec // 60:02d}:{sec % 60:02d}.{'250000' if sec % 60 == 10 else '000000'} master-0 kubenswrapper[2271]: host line {sec}\n")
PODLOG = os.path.join(inner, "namespaces", "example-app", "pods", "web-0", "web", "web", "logs", "current.log")
with open(PODLOG, "w") as f:
    for sec in range(0, 3600, 10):
        f.write(f"2026-10-20T14:{sec // 60:02d}:{sec % 60:02d}.500000000Z stdout F pod line {sec}\n")


def search(path, start, end, **extra):
    q, err = mg.validate({"paths": [path], "limit": 2000, "start": start, "end": end, **extra}, GATHER)
    if err:
        return err
    return mg.search(GATHER, q)["entries"]


rows = search(HOSTLOG, "2026-10-20T14:00", "2026-10-20T14:30")
check("must-gather, a host service log: 14:00 to 14:30 is 14:00:00 through 14:30:50 (186 lines), both ends in",
      isinstance(rows, list) and len(rows) == 186 and rows[0]["timestamp_obj"][:19] == "2026-10-20T14:00:00" and rows[-1]["timestamp_obj"][:19] == "2026-10-20T14:30:50", rows if isinstance(rows, str) else (len(rows), rows[:1], rows[-1:]))
rows = search(HOSTLOG, "2026-10-20T14:05:10", "2026-10-20T14:05:10")
check("must-gather: From and To 14:05:10 hold that second's line, micros and all (14:05:10.250000)", isinstance(rows, list) and [r["timestamp_obj"] for r in rows] == ["2026-10-20T14:05:10.250000"], rows)
rows = search(PODLOG, "2026-10-20T14:10:20", "2026-10-20T14:10:40")
check("must-gather, a container log (the stamp ends in Z: its clock time as written): 14:10:20 to 14:10:40 is three lines",
      isinstance(rows, list) and [r["message"] for r in rows] == ["pod line 620", "pod line 630", "pod line 640"], rows if isinstance(rows, str) else [r["message"] for r in rows])
rows = search(PODLOG, "2026-10-20", "2026-10-20")
check("must-gather: no time is the whole day (360 lines)", isinstance(rows, list) and len(rows) == 360, rows if isinstance(rows, str) else len(rows))
rows = search(PODLOG, "2026-10-20T00:00", "2026-10-20T14:59")
check("must-gather: a To of 14:59 holds 14:59:50 (the minute whole)", isinstance(rows, list) and len(rows) == 360, rows if isinstance(rows, str) else len(rows))
check("must-gather: a value that is no date and time is refused", search(PODLOG, "2026-10-20T14:00", "14:30") == "the end date is not an ISO timestamp" and search(PODLOG, "noon", "2026-10-20") == "the start date is not an ISO timestamp")
res = client.post("/mustgather_log_search", json={"directory": GATHER, "paths": [HOSTLOG], "start": "2026-10-20T14:00:10", "end": "2026-10-20T14:00:40", "limit": 100})
check("/mustgather_log_search: seconds are taken (four lines)", res.status_code == 200 and [e["message"] for e in res.get_json()["entries"]] == ["host line 10", "host line 20", "host line 30", "host line 40"], res.get_data(as_text=True)[:300])
# paged: the window holds through a cursor
q, _ = mg.validate({"paths": [HOSTLOG], "limit": 50, "start": "2026-10-20T14:00", "end": "2026-10-20T14:30"}, GATHER)
got, guard = [], 0
while guard < 20:
    guard += 1
    page = mg.search(GATHER, q)
    got.extend(page["entries"])
    if page.get("done") or not page.get("cursor"):
        break
    q, _ = mg.validate({"paths": [HOSTLOG], "limit": 50, "start": "2026-10-20T14:00", "end": "2026-10-20T14:30", "cursor": page["cursor"]}, GATHER)
check("must-gather: the window holds across the pages of a search (186 lines in pages of 50)", len(got) == 186 and guard >= 4, (len(got), guard))

# ---------------------------------------------------------------- the Histogram: the engine counts by the minute and checks the seconds at the window's ends
def hist(path, kind, start, end, workers=1):
    src = [{"path": path, "size": os.path.getsize(path), "kind": kind, "prefix": "", "label": os.path.basename(path), "link": os.path.basename(path), "year": 2026, "ref": "2026-10-21T08:00:00"}]
    a, b = lw.parse(start, end)
    return quiet(eng.analyse, eng.plan_items(src, a, b, workers=workers), a, b, workers=workers)["stats"]


st = hist(JOURNAL, "auto", "2026-10-20T14:00", "2026-10-20T14:30")
check("Histogram, a journal: 14:00 to 14:30 counts the window's lines, the rest outside", st["matched"] == len(want) and st["matched"] + st["outside"] == len(STAMPS), st)
st = hist(JOURNAL, "auto", "2026-10-20T14:00:10", "2026-10-20T14:00:40")
check("Histogram, a journal: seconds cut inside the first and the last minute (four lines)", st["matched"] == 4, st)
st = hist(JOURNAL, "auto", "2026-10-20T14:30:15", "2026-10-20T14:31")
check("Histogram: a From with seconds and a To that is a whole minute (14:30:15 to 14:31: the two lines with micros, :20 to :50, the six of 14:31)", st["matched"] == 2 + 4 + 6, st)
st = hist(PODLOG, "container", "2026-10-20T14:10:20", "2026-10-20T14:10:40")
check("Histogram, a container log: seconds are taken (three lines)", st["matched"] == 3 and st["outside"] == 357, st)
st = hist(ZONED, "auto", "2026-10-20T14:10", "2026-10-20T14:12:29")
check("Histogram, a zoned ISO log: the clock as written, To 14:12:29 leaves 14:12:30 out (two lines)", st["matched"] == 2, st)
st = hist(JOURNAL, "auto", "2026-10-20", "2026-10-20")
check("Histogram: no time is the whole day", st["matched"] == len(day20), st)
res = client.post("/log_histogram_stream", json={"directory": SOS, "report_type": "sosreport", "paths": [JOURNAL], "start": "2026-10-20T14:30", "end": "2026-10-20T14:00"})
check("/log_histogram_stream: an end before its start is a 400", res.status_code == 400 and (res.get_json() or {}).get("error") == "the end is before the start", res.get_data(as_text=True)[:200])
res = client.post("/log_histogram_stream", json={"directory": SOS, "report_type": "sosreport", "paths": [JOURNAL], "start": "2026-10-20T14:00", "end": "teatime"})
check("/log_histogram_stream: a value that is no date and time is a 400", res.status_code == 400 and "end" in (res.get_json() or {}).get("error", ""), res.get_data(as_text=True)[:200])

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{failed} check(s) failed" if failed else "\nAll checks passed")
sys.exit(1 if failed else 0)
