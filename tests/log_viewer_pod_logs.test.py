#!/usr/bin/env python3
"""
The sosreport Log Viewer and the Kubernetes pod logs of a report (var/log/pods).

The kubelet writes var/log/pods/<namespace>_<pod>_<uid>/<container>/<N>.log (rotated to <N>.log.<stamp>, older
rotations .gz), CRI lines: "<RFC 3339 time> <stdout|stderr> <F|P> <message>". This test builds a synthetic report
(tests/helpers/sos_pods_fixture.py: three namespaces, four pods, two containers in one of them, rotations, lines the
runtime cut, links in var/log/containers, links out of the report) and checks:

  the list    every pod log is listed once, named "namespace / pod / container / file", under one heading, after
              the other logs, in order; the rotations and the .gz too; var/log/containers links to listed files
              are not second entries; a link to a missing file and links OUT of the report are unavailable, and
              nothing outside the report is ever read;
  the lines   CRI lines with either zone spelling; a line the runtime cut (P ... F) is ONE entry, each stream
              joined on its own, a search phrase across the cut is in it; the levels by the shared rules; the
              date range of a file, plain and compressed; a date filter;
  the routes  the tab renders the names and the heading; the stream route reads a pod log and refuses the paths
              that lead out; the date-range route too;
  histogram   the pod logs are container sources; a cut line counts once, the same whether the file is read
              whole or in byte ranges.

Run: backend/venv/bin/python tests/log_viewer_pod_logs.test.py
"""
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
sys.path.insert(0, os.path.join(HERE, 'helpers'))

try:
    from flask import Flask
except ImportError:
    print('Missing dependency "flask". Run with the backend venv: backend/venv/bin/python tests/log_viewer_pod_logs.test.py')
    sys.exit(1)

import log_viewer as lv  # noqa: E402
import parsers.sosreport.log_viewer as parser_mod  # noqa: E402
import parsers.sosreport.log_histogram as sosh  # noqa: E402
import parsers.log_histogram as eng  # noqa: E402
import sos_pods_fixture as fx  # noqa: E402

results = []


def check(name, passed, detail=''):
    results.append((name, passed))
    print(f"{'PASS' if passed else 'FAIL'}: {name}{(' | ' + str(detail)[:900]) if detail and not passed else ''}")


root = tempfile.mkdtemp(prefix='lv-pods-')
try:
    paths = fx.build(root)
    report = paths['report']
    WEB = 'shop-frontend / web-7d9f8c6b5-abcde / web / '

    # ------------------------------------------------------------------ the names
    f = parser_mod.pod_log_fields(paths['web_current'])
    check('a pod log path gives namespace, pod, uid, container and file (the pod name keeps its hyphens, the uid is the last "_" piece)',
          f == {'namespace': 'shop-frontend', 'pod': 'web-7d9f8c6b5-abcde', 'uid': fx.UID['web'], 'container': 'web', 'file': '1.log'}, f)
    check('a path of another shape is not a pod log (a file beside the pods, a directory name without its pieces, another depth)',
          parser_mod.pod_log_fields(paths['stray']) is None and parser_mod.pod_log_fields('/r/var/log/pods/nounderscore/c/0.log') is None
          and parser_mod.pod_log_fields('/r/var/log/pods/a_b_c/c/deep/0.log') is None and parser_mod.pod_log_fields('/r/var/log/pods/_b_c/c/0.log') is None)
    check('pod log files: N.log, its rotation N.log.<stamp>, compressed or not - and nothing else in the directory',
          all(parser_mod.is_pod_log_file(paths[k]) for k in ('web_current', 'web_previous', 'web_rotated', 'web_gz'))
          and not parser_mod.is_pod_log_file(paths['notes']) and not parser_mod.is_pod_log_file(paths['stray'])
          and not parser_mod.is_pod_log_file('/r/var/log/pods/a_b_c/c/0.log.bak') and not parser_mod.is_pod_log_file('/r/var/log/pods/a_b_c/c/app.log'))

    # ------------------------------------------------------------------ the list
    data = parser_mod.parse(report)
    avail = data['available_logs']
    names = [s['name'] for s in avail]
    pod_entries = [s for s in avail if s.get('group')]
    expected_pods = [
        'kube-example / dns-default-x1y2z / dns / 0.log',
        'shop-backend / api-0 / api / 0.log',
        'shop-frontend / web-7d9f8c6b5-abcde / proxy / 0.log',
        WEB + '0.log',
        WEB + '1.log',
        WEB + '1.log.20261011-090000.gz',
        WEB + '1.log.20261012-090000',
    ]
    check('every pod log is listed as "namespace / pod / container / file", by namespace, pod, container, then the file',
          [s['name'] for s in pod_entries] == expected_pods, [s['name'] for s in pod_entries])
    check('they come after the other logs, under one heading, and carry their namespace, pod and container',
          names[-len(expected_pods):] == expected_pods and {s['group'] for s in pod_entries} == {parser_mod.POD_LOG_GROUP}
          and all(s['namespace'] and s['pod'] and s['container'] and s['type'] == 'application' and isinstance(s['size'], int) for s in pod_entries)
          and not any(s.get('group') for s in avail[:-len(expected_pods)]), names)
    check('the other logs are listed as before: the system journal first, the plain application log by its path',
          names[0] == 'journalctl (system)' and 'example-app.log' in names and 'pods/stray.log' in names, names)
    check('a file that is not a log is not listed', not any('notes.txt' in s['path'] for s in avail))
    real = [os.path.realpath(s['path']) for s in avail]
    check('no file is listed twice: the var/log/containers links to listed pod logs are not second entries',
          len(real) == len(set(real)) and not any('/containers/' in s['path'] for s in avail), [s['path'] for s in avail if '/containers/' in s['path']])
    inside_root = os.path.realpath(report)
    check('every listed log resolves inside the report', all(r.startswith(inside_root + os.sep) for r in real))
    unavail = {s['path']: s for s in data['unavailable_logs']}
    check('a link to a pod log the report does not hold is unavailable, not an error',
          paths['links']['gone'] in unavail and 'size' not in unavail[paths['links']['gone']])
    check('links that lead OUT of the report (in var/log/containers and in var/log/pods) are unavailable: never listed as readable',
          paths['links']['leak'] in unavail and paths['leak_pod'] in unavail
          and unavail[paths['leak_pod']]['name'] == 'shop-backend / leak-0 / leak / 0.log'
          and not any(s['path'] in (paths['links']['leak'], paths['leak_pod']) for s in avail), sorted(unavail))
    check('three unavailable entries in all (each link that leads out is named, though both lead to one file)', len(unavail) == 3, sorted(unavail))

    # a report whose pods directory was not collected but whose links were: each link once, still read as a container log
    lone = os.path.join(root, 'lone', 'report')
    os.makedirs(os.path.join(lone, 'var', 'log', 'containers'))
    os.makedirs(os.path.join(lone, 'var', 'log', 'elsewhere'))
    os.makedirs(os.path.join(lone, 'sos_commands'))
    with open(os.path.join(lone, 'var', 'log', 'elsewhere', 'kept'), 'w') as fh:
        fh.write('2026-10-12T10:00:00.000000000Z stdout F kept line\n')
    for n in ('one-0_shop-backend_one', 'two-0_shop-backend_two'):
        os.symlink(os.path.join('..', 'elsewhere', 'kept'), os.path.join(lone, 'var', 'log', 'containers', f'{n}-{fx.HEX}.log'))
    lone_logs = parser_mod.parse(lone)['available_logs']
    check('two links to one file that is not listed itself are one log', len(lone_logs) == 1 and '/containers/' in lone_logs[0]['path'], [s['path'] for s in lone_logs])

    # ------------------------------------------------------------------ the lines
    parser = parser_mod.get_parser_for_file(paths['web_current'])
    check('the pod logs (the rotations and the .gz too) are read by the container parser; the var/log/containers names as before',
          all(isinstance(parser_mod.get_parser_for_file(paths[k]), parser_mod.ContainerLogParser) for k in ('web_current', 'web_rotated', 'web_gz', 'api'))
          and isinstance(parser_mod.get_parser_for_file(paths['links']['web']), parser_mod.ContainerLogParser)
          and not isinstance(parser_mod.get_parser_for_file(os.path.join(report, 'var', 'log', 'containers', 'nova', 'nova-api.log')), parser_mod.ContainerLogParser))
    _, expected = fx.web_current_log()
    entries = parser.parse_entries(paths['web_current'], None, None)
    got = [(e['process'].split('[')[1].rstrip(']'), e['message']) for e in entries]
    check('the current log reads as its entries: both zone spellings, an empty message, a line that is no CRI line skipped', got == expected, got)
    joined = next((e for e in entries if fx.LONG_PHRASE in e['message']), None)
    check('a line the runtime cut (P, P, F) is ONE entry: the pieces joined, a phrase across the cut in it, the first piece\'s line number and time',
          joined is not None and joined['line_number'] == 3 and joined['timestamp_obj'] == '2026-10-12T10:00:02.300000'
          and joined['message'].endswith('charged 21.50)') and sum(1 for e in entries if 'mismatch' in e['message']) == 1, joined)
    check('the other stream\'s line between the pieces is its own entry, before the joined one ends',
          [e['message'] for e in entries].index('panic: synthetic stack frame 1') < entries.index(joined))
    check('a line cut at the file\'s end is an entry too', entries[-1]['message'] == 'shutting down, flushing' and entries[-1]['line_number'] == 10)
    check('the columns: the pod as namespace/pod, the container with its stream',
          all(e['hostname'] == 'shop-frontend/web-7d9f8c6b5-abcde' for e in entries) and entries[0]['process'] == 'web[stdout]' and entries[1]['process'] == 'web[stderr]'
          and entries[0]['timestamp'] == 'Oct 12 10:00:00', entries[0])
    sev = {e['message'][:12]: e['severity'] for e in entries}
    check('the levels by the shared rules: level=warning, ERROR, panic', sev['level=warnin'] == 'warning' and sev['ERROR order '] == 'error' and sev['panic: synth'] == 'critical', sev)
    streamed = list(parser.parse_entries_streaming(paths['web_current'], None, None))
    check('the streamed read gives the same entries', streamed == entries)
    window = parser.parse_entries(paths['web_current'], datetime(2026, 10, 12, 10, 0, 2), datetime(2026, 10, 12, 10, 0, 3))
    check('a date range keeps the entries inside it (a joined entry by its first piece\'s time)',
          [e['message'][:5] for e in window] == ['panic', 'ERROR', 'reque'], [e['message'] for e in window])
    gz = parser.parse_entries(paths['web_gz'], None, None)
    check('a compressed rotation is read through gzip', len(gz) == 5 and gz[-1]['severity'] == 'error' and gz[0]['message'] == 'older request 0', gz[:1])
    rot = parser.parse_entries(paths['web_rotated'], None, None)
    check('a rotation is read', len(rot) == 5 and rot[4]['message'] == 'rotated request 4')
    lo, hi, n = parser_mod.extract_date_range(paths['web_current'])
    check('the date range of a pod log: its first and last line\'s time', lo == datetime(2026, 10, 12, 10, 0, 0, 100000) and hi == datetime(2026, 10, 12, 10, 0, 5) and n > 0, (lo, hi, n))
    lo, hi, n = parser_mod.extract_date_range(paths['web_gz'])
    check('... and of a compressed one', lo == datetime(2026, 10, 11, 7, 0) and hi == datetime(2026, 10, 11, 7, 5) and n == 5, (lo, hi, n))
    link_entries = parser_mod.get_parser_for_file(paths['links']['api']).parse_entries(paths['links']['api'], None, None)
    check('a var/log/containers name still reads as before (the pod and the container from the file name)',
          len(link_entries) == 2 and link_entries[0]['hostname'] == 'api-0' and link_entries[0]['process'] == 'api[stdout]', link_entries[:1])
    missing = parser.parse_entries(os.path.join(report, 'var', 'log', 'pods', 'nope_nope_0', 'c', '0.log'), None, None)
    check('a file that is not there reads as no entries, not an error', missing == [])

    # ------------------------------------------------------------------ the routes
    app = Flask(__name__, template_folder=os.path.join(BACKEND, 'templates'))
    app.register_blueprint(lv.log_viewer)
    client = app.test_client()
    lv.parsed_cache.clear()
    r = client.post('/load_tab', json={'report_type': 'sosreport', 'tab': 'log_viewer', 'directory': report})
    html = (r.get_json() or {}).get('html', '')
    check('the tab renders: the heading once, the pod logs by their names, their paths on the checkboxes',
          r.status_code == 200 and html.count('class="ui-logview-group"') == 1 and f'data-group="{parser_mod.POD_LOG_GROUP}"' in html
          and all(name in html for name in expected_pods) and f'data-path="{paths["web_current"]}"' in html
          and 'data-namespace="shop-frontend"' in html and 'data-container="proxy"' in html, r.status_code)
    check('the heading stands right before the first pod log, after the other logs',
          html.index('ui-logview-group') > html.index('example-app.log') and html.index('ui-logview-group') < html.index(expected_pods[0]))
    check('the paths that lead out of the report are not offered; the note counts the three unavailable files',
          f'data-path="{paths["leak_pod"]}"' not in html and f'data-path="{paths["links"]["leak"]}"' not in html and '3 log files unavailable' in html)

    def stream(log_paths):
        res = client.post('/parse_log_viewer_stream', json={'directory': report, 'start_date': '2026-10-01T00:00:00', 'end_date': '2026-10-31T00:00:00', 'log_paths': log_paths})
        rows, done = [], None
        for line in res.get_data(as_text=True).splitlines():
            if line.startswith('data: '):
                msg = json.loads(line[6:])
                rows.extend(msg.get('entries') or [])
                if msg.get('done'):
                    done = msg
        return res.status_code, rows, done

    status, rows, done = stream([paths['web_current'], paths['web_gz']])
    check('the stream route reads the selected pod logs: the joined entry among the rows, the compressed file\'s rows too',
          status == 200 and done is not None and len(rows) == len(expected) + 5 and sum(1 for e in rows if fx.LONG_PHRASE in e['message']) == 1, (status, len(rows)))
    status, rows, done = stream([paths['leak_pod'], paths['links']['leak'], paths['outside']])
    check('... and reads nothing through a path that leads out of the report (with no path left it reads the system journal, as for no selection)',
          not any(fx.OUTSIDE_MARK in json.dumps(e) for e in rows) and all(e['hostname'] == 'node-1.example.test' for e in rows), (status, rows[:1]))
    r = client.post('/get_log_date_range', json={'directory': report, 'log_paths': [paths['api'], paths['leak_pod']]})
    body = (r.get_json() or {}).get('date_range') or {}
    check('the date-range route answers for a pod log (and ignores the path that leads out)',
          r.status_code == 200 and str(body.get('start', ''))[:19] == '2026-10-12T10:00:00' and str(body.get('end', ''))[:19] == '2026-10-12T10:00:02', body)

    # ------------------------------------------------------------------ the histogram
    page = sosh.parse(report)
    check('the Histogram lists the same logs (the pod logs with their names), the system journal preselected',
          [s['name'] for s in page['available_logs']] == names and [s['name'] for s in page['available_logs'] if s['checked']] == ['journalctl (system)'])
    srcs, err = sosh.sources_for(report, [paths['web_current'], paths['web_gz'], paths['leak_pod'], paths['outside']])
    check('its sources: the pod logs as container logs, labelled by their names; the paths that lead out dropped',
          err is None and [(s['kind'], s['label']) for s in srcs] == [('container', WEB + '1.log'), ('container', WEB + '1.log.20261011-090000.gz')], (err, srcs))
    one, _ = sosh.sources_for(report, [paths['web_current']])
    res = eng.analyse(eng.plan_items(one, workers=1), workers=1)
    check('a line the runtime cut counts once: the current log is its 7 entries, not its 9 CRI lines',
          res['stats']['matched'] == len(expected), res['stats'])

    # a larger log, every third line cut in three: read whole and in byte ranges, the same counts and templates
    big = os.path.join(report, 'var', 'log', 'pods', f"shop-backend_bulk-0_{fx.UID['leak']}".replace('leak', 'bulk'), 'bulk', '0.log')
    os.makedirs(os.path.dirname(big))
    logical = 0
    with open(big, 'w') as fh:
        for i in range(6000):
            stamp = f'2026-10-12T10:{(i // 100) % 60:02d}:{i % 60:02d}.000000000Z'
            if i % 3 == 0:
                fh.write(f'{stamp} stdout P request {i} began, body: ' + 'x' * 40 + '\n')
                fh.write(f'{stamp} stderr F side note {i}\n')
                fh.write(f'{stamp} stdout P ' + 'y' * 40 + '\n')
                fh.write(f'{stamp} stdout F ' + 'z' * 40 + ' done\n')
                logical += 2
            else:
                fh.write(f'{stamp} stdout F request {i} served in {i % 7} ms\n')
                logical += 1
    bulk_entries = parser.parse_entries(big, None, None)
    bulk, _ = sosh.sources_for(report, [big])
    whole = eng.analyse(eng.plan_items(bulk, workers=1), workers=1)
    saved = dict(eng.LIMITS)
    try:
        eng.LIMITS['min_chunk_bytes'] = 20_000
        eng.LIMITS['chunk_bytes'] = 50_000
        eng.LIMITS['parallel_min_bytes'] = 1
        items = eng.plan_items(bulk, workers=4)
        ranged = eng.analyse(items, workers=1)
    finally:
        eng.LIMITS.update(saved)
    check('the viewer and the histogram agree on a log with cut lines (the same number of entries)',
          len(bulk_entries) == logical and whole['stats']['matched'] == logical, (len(bulk_entries), logical, whole['stats']))
    check(f'read in {len(items)} byte ranges, the histogram gives the same counts and the same templates as read whole',
          len(items) > 5 and ranged['stats']['matched'] == whole['stats']['matched']
          and sorted((t['count'], t['template']) for t in ranged['templates']) == sorted((t['count'], t['template']) for t in whole['templates']),
          (len(items), ranged['stats'], whole['stats']))
finally:
    shutil.rmtree(root, ignore_errors=True)

failed = [n for n, p in results if not p]
print(f'\nSUMMARY: {len(results) - len(failed)}/{len(results)} passed')
sys.exit(1 if failed else 0)
