#!/usr/bin/env python3
"""
The Log Viewers' filters applied server-side at load (backend/log_viewer.py /parse_log_viewer_stream for a
sosreport, parsers/mustgather/log_viewer.search for a must-gather): plain substrings - any of `query`, none of
`exclude`, over "host process message", lower-cased - a level, a process / source. The rows that arrive are the
matches across every selected file; a term that is not a string is a 400; a pattern is just text.

The search field's tree (`expr`: and / or / not over plain terms, parsers/log_query.py - the grammar is the page's,
diagLogQuery in diagnostics-ui.js): "term1, nonexistent" is any-of (the first term's rows), "term1 nonexistent" is
all-of (no row), a negated term and a negated phrase drop their rows; the text matched carries the timestamp as the
viewer shows it, with the day unpadded and as ISO, and a run of whitespace is one space; a tree that is not one is a 400.

Run: backend/venv/bin/python tests/log_viewer_server_filters.test.py
"""
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
BACKEND = os.path.join(REPO, 'backend')
sys.path.insert(0, BACKEND)
sys.path.insert(0, os.path.join(HERE, 'fixtures', 'diagnostics-mock'))

from flask import Flask  # noqa: E402
import log_viewer as lv_routes  # noqa: E402
import mock_sosreport  # noqa: E402
from parsers import log_query  # noqa: E402
from parsers.sosreport.log_viewer import parse_journal_line  # noqa: E402

failed = 0


def check(name, passed, detail=''):
    global failed
    print(f"{'PASS' if passed else 'FAIL'}: {name}{(' | ' + str(detail)[:500]) if detail and not passed else ''}")
    if not passed:
        failed += 1


WORK = tempfile.mkdtemp(prefix="sos-server-filters-")
SOS = os.path.join(WORK, "sosreport-web-01-2026-10-13-abcdef")
mock_sosreport.build(SOS)
JOURNAL = os.path.join(SOS, "sos_commands", "logs", "journalctl_--no-pager")
with open(JOURNAL, encoding='utf-8', errors='ignore') as f:
    LINES = [parse_journal_line(line.rstrip('\n'), 2026) for line in f]
ROWS = [j for j in LINES if j]
START, END = "2026-10-01T00:00", "2026-10-13T00:00"


def text_of(j):
    return f"{j['host']} {j['process']} {j['message']}".lower()


app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
app.register_blueprint(lv_routes.log_viewer)
app.secret_key = "server-filters-test"
client = app.test_client()


def stream(**extra):
    body = {"directory": SOS, "start_date": START, "end_date": END, "log_paths": [JOURNAL], **extra}
    res = client.post("/parse_log_viewer_stream", json=body)
    if res.status_code != 200:
        return res.status_code, None, None
    chunks = [json.loads(line[6:]) for line in res.get_data(as_text=True).split("\n") if line.startswith("data: ")]
    entries = [e for c in chunks for e in c.get("entries", [])]
    last = [c for c in chunks if "total_count" in c]
    return 200, entries, (last[-1] if last else {})


status, every, info = stream()
check(f"the stream without filters: every dated line of the journal ({len(every)} rows)", status == 200 and len(every) == len(ROWS) and info.get("total_count") == len(ROWS), (status, len(every), len(ROWS), info))
want = [j for j in ROWS if "example-worker" in text_of(j)]
status, got, info = stream(query=["example-worker"])
check(f"query=['example-worker']: the {len(want)} matching rows only, total_count the matches, scanned the lines read", status == 200 and len(got) == len(want) and all("example-worker" in f"{e['hostname']} {e['process']} {e['message']}".lower() for e in got) and info.get("total_count") == len(want) and info.get("scanned") == len(ROWS), (status, len(got), len(want), info))
want = [j for j in ROWS if ("example-worker" in text_of(j) or "sshd" in text_of(j)) and "session" not in text_of(j)]
status, got, info = stream(query=["example-worker", "SSHD"], exclude=["Session"])
check(f"two terms are any-of, exclude none-of, case-insensitive ({len(want)} rows)", status == 200 and len(got) == len(want), (len(got), len(want)))
want = [j for j in ROWS if j['process'] == 'kernel']
status, got, info = stream(process="kernel")
check(f"process='kernel': that process's rows only ({len(want)})", status == 200 and len(got) == len(want) and all(e['process'] == 'kernel' for e in got), (len(got), len(want)))
status, got, info = stream(level="error")
check("level='error': every row an error, fewer than all", status == 200 and 0 < len(got) < len(ROWS) and all(e['severity'] == 'error' for e in got), (status, len(got)))
status, got, info = stream(query=["a.b*c"])
check("a pattern is plain text: 'a.b*c' matches nothing", status == 200 and got == [] and info == {} or (status == 200 and len(got) == 0), (status, len(got) if got is not None else None))
check("a term that is not a string is a 400", stream(query=[1])[0] == 400 and stream(exclude={"a": 1})[0] == 400 and stream(process=5)[0] == 400)
check("an unknown level is a 400", stream(level="loud")[0] == 400)

# ---- the search field's tree (expr) ----
T = lambda v: {"op": "term", "v": v}  # noqa: E731
AND = lambda *a: {"op": "and", "args": list(a)}  # noqa: E731
OR = lambda *a: {"op": "or", "args": list(a)}  # noqa: E731
NOT = lambda a: {"op": "not", "arg": a}  # noqa: E731
TEXTS = [log_query.row_text(e) for e in every]


def expect(tree):
    return sum(1 for t in TEXTS if log_query.matches(log_query.validate(tree)[0], t))


n_worker = expect(T("example-worker"))
status, got, info = stream(query=["example-worker", "xxxxxxxx-not-in-any-line"])
check(f"'term1, nonexistent' (the comma: any of them) keeps the first term's {n_worker} rows", status == 200 and 0 < n_worker == len(got), (status, len(got or []), n_worker))
status, got, info = stream(expr=OR(T("example-worker"), T("xxxxxxxx-not-in-any-line")))
check("the same as a tree (or): the same rows", status == 200 and len(got) == n_worker, (status, len(got or []), n_worker))
status, got, info = stream(expr=AND(T("example-worker"), T("xxxxxxxx-not-in-any-line")))
check("'term1 nonexistent' (a space: all of them) keeps no row, and the scan still read every line", status == 200 and got == [] and info.get("total_count") == 0 and info.get("scanned") == len(ROWS), (status, len(got or []), info))
status, got, info = stream(expr=T("xxxxxxxx-not-in-any-line"))
check("a term that is in no line keeps no row", status == 200 and got == [], (status, len(got or [])))
n_example = expect(T("example"))
# a phrase of the data itself: the first two words of an "example" row's message, upper-cased, a run of spaces between
phrase = " ".join(next(e for e in every if "example" in log_query.row_text(e))["message"].split()[:2])
tree = AND(T("example"), NOT(T(phrase.upper().replace(" ", "   "))))
status, got, info = stream(expr=tree)
check(f"and + a negated phrase ('{phrase}'): the rows with the first and without the phrase ({expect(tree)} of {n_example})", status == 200 and len(got) == expect(tree) < n_example and all(log_query.normalize(phrase) not in log_query.row_text(e) for e in got), (status, len(got or []), expect(tree), n_example))
tree = AND(OR(T("SSHD"), T("Example-Worker")), NOT(T("session")))
status, got, info = stream(expr=tree)
check(f"a group of either and a negated word, any case ({expect(tree)} rows)", status == 200 and 0 < expect(tree) == len(got), (status, len(got or []), expect(tree)))
tree = NOT(T("example-worker"))
status, got, info = stream(expr=tree)
check("a negation alone: every other row", status == 200 and len(got) == len(every) - n_worker, (status, len(got or []), len(every) - n_worker))

# the timestamp: as the viewer shows it, with the day unpadded, as ISO; whitespace runs are one space
shown = every[0]["timestamp"]            # the journal's own text: "Oct  9 00:00:00" (a single-digit day padded with a space)
minute = shown[:12]
n_minute = sum(1 for e in every if e["timestamp"].startswith(minute))
status, got, info = stream(expr=T(minute))
check(f"the timestamp as shown ('{minute}') finds that minute's {n_minute} rows at load", status == 200 and 0 < n_minute <= len(got) and all(log_query.has(log_query.normalize(minute), log_query.row_text(e)) for e in got) and len(got) == expect(T(minute)), (status, len(got or []), n_minute))
day = shown[:6]
unpadded = day[:4] + day[4:].lstrip("0 ")
n_day = sum(1 for e in every if e["timestamp"].startswith(day))
status, got, info = stream(expr=T(unpadded + "  " + shown[7:9] + ":"))
check(f"the day unpadded and a run of spaces ('{unpadded}  {shown[7:9]}:') finds the rows of '{day} {shown[7:9]}:'", status == 200 and len(got) == sum(1 for e in every if e["timestamp"].startswith(day + " " + shown[7:9] + ":")) > 0, (status, len(got or [])))
iso_day = every[0]["timestamp_obj"][:10]
status, got, info = stream(expr=AND(T(iso_day), NOT(T("example-worker"))))
check(f"the ISO day ('{iso_day}') and a negated term: that day's rows without it", status == 200 and 0 < len(got) == sum(1 for e in every if e["timestamp_obj"].startswith(iso_day) and "example-worker" not in log_query.row_text(e)) <= n_day, (status, len(got or []), n_day))
check("row_text: the shown timestamp, the unpadded day, the columns, whitespace collapsed; after a NUL the ISO timestamp with T and with a space",
      log_query.row_text({"timestamp": "Oct 05 15:46:03", "timestamp_obj": "2026-10-05T15:46:03", "severity": "info", "hostname": "web-01", "process": "sshd", "pid": "7", "message": "a   b\n c"})
      == "oct 05 15:46:03 oct 5 15:46:03 info web-01 sshd 7 a b c\x002026-10-05t15:46:03 2026-10-05 15:46:03")
YEAR = {"timestamp": "Oct 05 15:46:03", "timestamp_obj": "2026-10-05T15:46:03", "severity": "info", "hostname": "web-01", "process": "sshd", "pid": "7", "message": "accepted"}
check("the ISO timestamp answers only a term that starts like a date: '2026-10-05' and '2026-10-05 15:4' find the row, a loose '20' or '26' (the year's digits) does not",
      all(log_query.matches(T(t), log_query.row_text(YEAR)) for t in ("2026-10-05", "2026-10-05 15:4", "2026-10-05t15:46", "oct 5 15:46", "oct 05")) and not any(log_query.matches(T(t), log_query.row_text(YEAR)) for t in ("20", "26", "10-05", "t15")))

# a tree that is not one
deep = T("a")
for _ in range(40):
    deep = NOT(AND(deep, T("b")))
bad = [{"op": "regex", "v": "a.*"}, {"op": "term", "v": 5}, {"op": "term", "v": "   "}, {"op": "term", "v": "x" * 201}, {"op": "and", "args": []}, {"op": "or", "args": "a"}, {"op": "not"}, "error", ["a"], deep, OR(*[T(f"t{i}") for i in range(201)])]
codes = [stream(expr=b)[0] for b in bad]
check("a tree that is not one (an unknown op, a term not text / empty / over 200 characters, no args, a string, a list, too deep, over 200 nodes) is a 400", codes == [400] * len(bad), codes)
check("the term lists are normalized the same (lower case, whitespace runs), empties dropped, 20 at most", log_query.terms(["  A   b ", "", " "]) == ["a b"] and log_query.terms("X") == ["x"] and log_query.terms([1]) is None and len(log_query.terms([f"t{i}" for i in range(30)])) == 20)

shutil.rmtree(WORK, ignore_errors=True)
print(f"\n{'FAILED' if failed else 'All checks passed'} ({failed} failed)")
sys.exit(1 if failed else 0)
