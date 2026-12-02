#!/usr/bin/env python3
"""A synthetic sosreport tree with Kubernetes pod logs, for the Log Viewer's var/log/pods tests.

    build(root) -> a dict of the paths the tests name (see its end); the report is root/sosreport-pods-example
    python3 tests/helpers/sos_pods_fixture.py --out DIR   builds it there and prints that dict as JSON

Every name is made up (namespaces shop-frontend, shop-backend, kube-example; hosts under example.test). The tree:

  sos_commands/logs/journalctl_--no-pager        the system journal (three lines)
  var/log/example-app.log                        a plain application log
  var/log/pods/<namespace>_<pod>_<uid>/<container>/<N>.log   the pods' container logs, CRI lines:
    shop-frontend / web-7d9f8c6b5-abcde / web      0.log (a previous run), 1.log (the current one: lines the
                                                   runtime cut - P, P, F - on stdout with a stderr line between
                                                   them, both zone spellings, a line cut at the file's end),
                                                   1.log.20261012-090000 (a rotation), 1.log.20261011-090000.gz
                                                   (an older one, compressed)
    shop-frontend / web-7d9f8c6b5-abcde / proxy    0.log
    shop-backend / api-0 / api                     0.log
    kube-example / dns-default-x1y2z / dns         0.log
    ... / web / notes.txt                          not a log: never listed
  var/log/pods/stray.log                         a file that is not in a pod's directory
  var/log/containers/                            what the kubelet links there:
    web-..._shop-frontend_web-<id>.log             -> the web container's 1.log (a second name for a listed file)
    api-0_shop-backend_api-<id>.log                -> the api container's 0.log (the same)
    gone-0_shop-backend_gone-<id>.log              -> a pod log the report does not hold (dangling)
    leak-0_shop-backend_leak-<id>.log              -> a file OUTSIDE the report
  var/log/pods/shop-backend_leak-0_<uid>/leak/0.log   -> the same file outside the report
  (root)/outside/outside-the-report.log          that file: it must never be listed as readable, nor read
"""
import argparse
import gzip
import json
import os
import sys

REPORT = 'sosreport-pods-example'
UID = {'web': '11111111-2222-4333-8444-555555555555', 'api': 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
       'dns': '99999999-8888-4777-8666-555555555555', 'leak': '12121212-3434-4565-8787-909090909090'}
HEX = '0123456789abcdef' * 4
OUTSIDE_MARK = 'OUTSIDE-THE-REPORT-MARK'
LONG_PHRASE = 'checkout total mismatch'      # sits across a cut of the long line: found only when the pieces are joined


def _write(path, text, mode='w'):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if path.endswith('.gz'):
        with gzip.open(path, 'wt', encoding='utf-8') as f:
            f.write(text)
        return
    with open(path, mode, encoding='utf-8') as f:
        f.write(text)


def web_current_log():
    """The web container's current log (1.log) and what it must read as: (text, the expected entries' messages)."""
    head = 'order 4711 failed: checkout to'
    tail = 'tal mismatch for cart 99 (expected 12.50, charged 21.50)'
    lines = [
        '2026-10-12T10:00:00.100000001Z stdout F web starting on :8080',
        '2026-10-12T10:00:01.200000002+00:00 stderr F level=warning msg="slow upstream" upstream=api.shop-backend.example.test',
        # one long line, cut twice by the runtime; a stderr line arrives between its pieces
        '2026-10-12T10:00:02.300000003Z stdout P ERROR ' + head,
        '2026-10-12T10:00:02.300000004Z stderr F panic: synthetic stack frame 1',
        '2026-10-12T10:00:02.300000005Z stdout P ' + tail[:20],
        '2026-10-12T10:00:02.300000006Z stdout F ' + tail[20:],
        '2026-10-12T10:00:03Z stdout F request served path=/cart status=200',
        '2026-10-12T10:00:04.5Z stdout F ',
        'not a container line at all',
        # the file ends in the middle of a line (the run was cut short)
        '2026-10-12T10:00:05.000000000Z stderr P shutting down, flushing',
    ]
    expected = [
        ('stdout', 'web starting on :8080'),
        ('stderr', 'level=warning msg="slow upstream" upstream=api.shop-backend.example.test'),
        ('stderr', 'panic: synthetic stack frame 1'),
        ('stdout', 'ERROR ' + head + tail),
        ('stdout', 'request served path=/cart status=200'),
        ('stdout', ''),
        ('stderr', 'shutting down, flushing'),
    ]
    return '\n'.join(lines) + '\n', expected


def build(root):
    report = os.path.join(root, REPORT)
    log = os.path.join(report, 'var', 'log')
    pods = os.path.join(log, 'pods')
    _write(os.path.join(report, 'sos_commands', 'logs', 'journalctl_--no-pager'),
           'Oct 12 09:59:58 node-1.example.test kubelet[1200]: synthetic kubelet line one\n'
           'Oct 12 10:00:00 node-1.example.test kubelet[1200]: synthetic kubelet line two\n'
           'Oct 12 10:00:06 node-1.example.test crio[1100]: synthetic runtime line\n')
    _write(os.path.join(report, 'sos_commands', 'date', 'date'), 'Mon Oct 12 12:00:00 UTC 2026\n')
    _write(os.path.join(log, 'example-app.log'), 'synthetic application log line\n')

    web_dir = os.path.join(pods, f"shop-frontend_web-7d9f8c6b5-abcde_{UID['web']}")
    web = os.path.join(web_dir, 'web')
    current, _ = web_current_log()
    _write(os.path.join(web, '1.log'), current)
    _write(os.path.join(web, '0.log'),
           '2026-10-12T08:00:00.000000001Z stdout F web starting on :8080\n'
           '2026-10-12T08:00:09.000000002Z stderr F fatal: synthetic crash of the previous run\n')
    _write(os.path.join(web, '1.log.20261012-090000'),
           ''.join(f'2026-10-12T08:3{i}:00.000000000Z stdout F rotated request {i}\n' for i in range(5)))
    _write(os.path.join(web, '1.log.20261011-090000.gz'),
           ''.join(f'2026-10-11T07:0{i}:00.000000000Z stdout F older request {i}\n' for i in range(4))
           + '2026-10-11T07:05:00.000000000Z stderr F level=error msg="synthetic compressed error"\n')
    _write(os.path.join(web, 'notes.txt'), 'not a log\n')
    _write(os.path.join(web_dir, 'proxy', '0.log'),
           '2026-10-12T10:00:00.500000000Z stdout F proxy listening\n'
           '2026-10-12T10:00:01.500000000Z stdout F GET /healthz 200\n')
    api = os.path.join(pods, f"shop-backend_api-0_{UID['api']}", 'api', '0.log')
    _write(api, '2026-10-12T10:00:00.000000000Z stdout F api ready\n'
                '2026-10-12T10:00:02.000000000Z stderr F level=error msg="synthetic database timeout"\n')
    dns = os.path.join(pods, f"kube-example_dns-default-x1y2z_{UID['dns']}", 'dns', '0.log')
    _write(dns, '2026-10-12T09:59:59.000000000Z stdout F [INFO] synthetic resolver ready\n')
    _write(os.path.join(pods, 'stray.log'), '2026-10-12T10:00:00.000000000Z stdout F a file beside the pods\n')

    outside = os.path.join(root, 'outside', 'outside-the-report.log')
    _write(outside, f'2026-10-12T10:00:00.000000000Z stdout F {OUTSIDE_MARK}\n')

    containers = os.path.join(log, 'containers')
    os.makedirs(containers, exist_ok=True)
    links = {
        'web': (f'web-7d9f8c6b5-abcde_shop-frontend_web-{HEX}.log', os.path.join('..', 'pods', os.path.basename(web_dir), 'web', '1.log')),
        'api': (f'api-0_shop-backend_api-{HEX}.log', os.path.join('..', 'pods', f"shop-backend_api-0_{UID['api']}", 'api', '0.log')),
        'gone': (f'gone-0_shop-backend_gone-{HEX}.log', os.path.join('..', 'pods', 'shop-backend_gone-0_00000000-0000-4000-8000-000000000000', 'gone', '0.log')),
        'leak': (f'leak-0_shop-backend_leak-{HEX}.log', outside),
    }
    for name, target in links.values():
        os.symlink(target, os.path.join(containers, name))
    leak_pod = os.path.join(pods, f"shop-backend_leak-0_{UID['leak']}", 'leak', '0.log')
    os.makedirs(os.path.dirname(leak_pod), exist_ok=True)
    os.symlink(outside, leak_pod)

    return {
        'root': root, 'report': report, 'outside': outside,
        'web_current': os.path.join(web, '1.log'), 'web_previous': os.path.join(web, '0.log'),
        'web_rotated': os.path.join(web, '1.log.20261012-090000'), 'web_gz': os.path.join(web, '1.log.20261011-090000.gz'),
        'proxy': os.path.join(web_dir, 'proxy', '0.log'), 'api': api, 'dns': dns, 'stray': os.path.join(pods, 'stray.log'),
        'notes': os.path.join(web, 'notes.txt'), 'leak_pod': leak_pod,
        'links': {key: os.path.join(containers, name) for key, (name, _) in links.items()},
    }


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    json.dump(build(os.path.abspath(args.out)), sys.stdout)
