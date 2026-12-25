#!/usr/bin/env python3
"""
Guards the grouped audit view (backend/audit_view.py, GET /api/admin/audit):
  - without `view` the route answers what it always did ({entries}: the last
    `limit` lines, newest first) - what an older client asks for
  - ?view=groups: repeats of the same event (same action, same fields) are
    one group with its count, first and last time and the single times
    (newest first, capped, the count stays true); by day in the reader's
    time zone, or over the whole period
  - an account used from a new address / by a new device is marked (its
    first ones are not); failures, deletions and those need attention
  - a device is what a line names with device_id (a linked desktop): a
    second desktop behind a known address is a new device, two desktops
    nobody named differ too; a browser session and a line written before
    the field existed are never one; whatever a device does after it was
    revoked (singly, or all at a password recovery) is marked and needs
    attention
  - filters (kind, attention, account, search, time range) and the summary
    of the last 24 hours and 7 days, which ignores the filters
  - paging over the groups of the WHOLE filtered log: pages do not overlap,
    their counts add up to the total, an offset past the end is the last page
  - ?view=events: the filtered lines, flat (the export), capped and marked
    truncated
  - administrators only (401 signed out, 403 for a user), also for a device
    token; lines that are not audit lines are skipped and counted
  - src/utils/auditGroups.js (the client's copy for an older server) gives
    the very same answer from the same lines

Flask test client over https://console.test, synthetic accounts and a
synthetic log (tests/helpers/audit-fixture.py: invented names,
documentation addresses). Run: backend/venv/bin/python tests/audit_view.test.py
"""
import calendar
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
BACKEND = os.path.join(REPO, 'backend')
TMP = tempfile.mkdtemp(prefix='jacarium-audit-view-')
HOME = os.path.join(TMP, 'data')
os.makedirs(HOME)
os.environ['HOME'] = HOME
os.environ['JACARIUM_AUTH_MODE'] = 'accounts'
os.environ['JACARIUM_REPORTS_ROOT'] = os.path.join(HOME, 'reports')
os.environ['JACARIUM_KNOWN_HOSTS'] = os.path.join(HOME, '.ssh', 'known_hosts')
os.environ.pop('JACARIUM_ENV_FILE', None)
os.environ.pop('JACARIUM_ACCOUNTS_DB', None)
sys.path.insert(0, BACKEND)
os.chdir(BACKEND)
import app as app_module  # noqa: E402
import audit_view  # noqa: E402

spec = importlib.util.spec_from_file_location('audit_fixture', os.path.join(HERE, 'helpers', 'audit-fixture.py'))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)

BASE = 'https://console.test'
HDR = {'X-Requested-With': 'Jacarium'}
results = []


def check(name, passed, detail=''):
    results.append((name, bool(passed)))
    print(f"{'PASS' if passed else 'FAIL'} - {name}{f' ({str(detail)[:300]})' if detail else ''}")


def body(r):
    try:
        return r.get_json() or {}
    except Exception:
        return {}


def client(agent='test'):
    c = app_module.app.test_client()
    c.environ_base['HTTP_USER_AGENT'] = agent
    return c


def post(c, path, payload=None):
    return c.post(path, json=payload or {}, headers=HDR, base_url=BASE)


def get(c, path):
    return c.get(path, base_url=BASE)


# --- accounts, then the synthetic log in place of what the setup wrote -------------------
code = open(os.path.join(HOME, 'setup-code')).read().strip()
alex = client('alex-laptop')
check('the administrator exists', post(alex, '/api/auth/setup', {'setupCode': code, 'username': 'alex', 'password': 'alexs password', 'displayName': 'Alex'}).status_code == 201)
post(alex, '/api/admin/users', {'username': 'sam', 'password': 'sams password 1', 'displayName': 'Sam'})
sam = client('sam-phone')
check('a user signs in', post(sam, '/api/auth/login', {'username': 'sam', 'password': 'sams password 1'}).status_code == 200)
device = body(post(alex, '/api/auth/devices', {'name': 'alexs desktop'}))

NOW = calendar.timegm((2026, 12, 25, 11, 0, 0))     # 12:00 at +0100
LOG = os.path.join(HOME, 'accounts-audit.log')
LINES = fixture.lines(NOW)
with open(LOG, 'w', encoding='utf-8') as fh:
    fh.write('\n'.join(LINES) + '\n')
EVENTS = len(LINES) - 2          # two lines are not audit lines
DAY = 86400


def groups(query=''):
    r = get(alex, f'/api/admin/audit?view=groups&tz=60{"&" if query else ""}{query}')
    return body(r)


def find(answer, **want):
    return [g for g in answer['groups'] if all((g.get(k) if k in g else g['fields'].get(k)) == v for k, v in want.items())]


# --- the route as an older client knows it ------------------------------------------------
r = get(alex, '/api/admin/audit?limit=5')
old = body(r)
check('without `view` the answer is the flat one, unchanged: {entries} alone, the last lines, newest first', r.status_code == 200 and list(old.keys()) == ['entries'] and len(old['entries']) == 5 and old['entries'][0]['action'] == 'data-deleted' and set(old['entries'][0].keys()) == {'at', 'action', 'fields'}, old['entries'][:1])
check('...an unknown `view` too', list(body(get(alex, '/api/admin/audit?view=nonsense&limit=3')).keys()) == ['entries'])

# --- permission ---------------------------------------------------------------------------
for view in ('groups', 'events'):
    check(f'view={view}: a signed-out request is refused (401)', get(client(), f'/api/admin/audit?view={view}').status_code == 401)
    check(f'view={view}: a user who is no administrator is refused (403), with nothing of the log', get(sam, f'/api/admin/audit?view={view}').status_code == 403 and 'groups' not in body(get(sam, f'/api/admin/audit?view={view}')) and 'entries' not in body(get(sam, f'/api/admin/audit?view={view}')))
r = client('alex-desktop').get('/api/admin/audit?view=groups', headers={'Authorization': f'Bearer {device["token"]}', **HDR}, base_url=BASE)
check("an administrator's linked desktop (device token) reads the grouped view", r.status_code == 200 and body(r).get('view') == 'groups', r.status_code)

# --- grouping -----------------------------------------------------------------------------
week = groups(f'since={NOW - 7 * DAY}')
check('the grouped view answers', week.get('view') == 'groups' and week.get('by') == 'day', list(week.keys()))
check('the last 7 days: 14 events in 8 rows', week['totalEvents'] == 14 and week['totalGroups'] == 8 and len(week['groups']) == 8, f"{week['totalEvents']} / {week['totalGroups']}")
tickets = find(week, action='central-ticket', day='2026-12-23')
check('three tickets of one account, kind and address on one day are ONE row with count 3', len(tickets) == 1 and tickets[0]['count'] == 3, tickets)
t = tickets[0]
check('...with its first and last time and the single times, newest first', t['first'].startswith('2026-12-23T13:49:57') and t['last'].startswith('2026-12-23T22:30:57') and len(t['times']) == 3 and t['times'] == sorted(t['times'], reverse=True) and t['times'][0] == t['lastTs'] and t['times'][-1] == t['firstTs'], t)
check('...and who, what kind and where from', t['fields'] == {'user': 'alex', 'identity': 'alex@account-1', 'ip': '192.0.2.10', 'device': 'session'} and t['severity'] == 'routine' and t['category'] == 'routine')
today = find(week, action='central-ticket', day='2026-12-25')
check('another device (a linked desktop) and a different address are rows of their own', sorted((g['fields']['ip'], g['count']) for g in today) == [('192.0.2.10', 2), ('203.0.113.77', 1)], today)
failed = find(week, action='sign-in-failed')
check('four failed sign-ins from one address are one row, a warning that needs attention', len(failed) == 1 and failed[0]['count'] == 4 and failed[0]['severity'] == 'warning' and failed[0]['category'] == 'failure' and failed[0]['attention'] is True, failed)
check('rows come newest first, day by day', [g['day'] for g in week['groups']] == sorted((g['day'] for g in week['groups']), reverse=True) and week['groups'][0]['action'] == 'data-deleted' and week['groups'][0]['severity'] == 'danger', [(g['day'], g['action']) for g in week['groups']])
check('the counts of the rows add up to the events', sum(g['count'] for g in week['groups']) == week['totalEvents'])

period = groups(f'since={NOW - 7 * DAY}&by=period')
ticket_rows = sorted((g['fields']['device'], g['fields']['ip'], g['count']) for g in find(period, action='central-ticket'))
check('by=period groups over the days: the session tickets of three days are one row of 4', period['by'] == 'period' and ticket_rows == [('session', '192.0.2.10', 4), ('token', '192.0.2.10', 2), ('token', '203.0.113.77', 1)] and all(g['day'] is None for g in period['groups']), ticket_rows)
session = find(period, device='session')[0]
check('...first seen on the 23rd, last on the 24th', session['first'].startswith('2026-12-23T13:49:57') and session['last'].startswith('2026-12-24T21:11:13'))

far = body(get(alex, f'/api/admin/audit?view=groups&tz=-600&since={NOW - 7 * DAY}'))
check("the day is the reader's (tz, minutes east of UTC): at UTC-10 this morning's tickets belong to the 24th", sorted(g['count'] for g in far['groups'] if g['action'] == 'central-ticket' and g['fields']['device'] == 'token' and g['day'] == '2026-12-24') == [1, 2] and not [g for g in far['groups'] if g['day'] == '2026-12-25' and g['action'] == 'central-ticket'], [(g['day'], g['action'], g['count']) for g in far['groups']])
own = body(get(alex, f'/api/admin/audit?view=groups&since={NOW - 7 * DAY}&tz=nonsense'))
check('without a usable tz the day is the one the server wrote', len([g for g in own['groups'] if g['day'] == '2026-12-25']) == 3)

# --- new addresses and devices ------------------------------------------------------------
new = find(week, ip='203.0.113.77')[0]
check('an account used from an address and by a device it never used before is marked', new['newAddress'] is True and new['newDevice'] is True and new['attention'] is True, new)
check('...the known address and device are not', all(not g['newAddress'] and not g['newDevice'] for g in find(week, ip='192.0.2.10')))
everything = groups('by=period&limit=200')
check("an account's very first address is nothing new", all(not g['newAddress'] for g in find(everything, action='sign-in')), [g['fields'] for g in find(everything, action='sign-in')])
check('a failed sign-in is no "new address" (it is a failure already)', failed[0]['newAddress'] is False)

# --- devices: told apart by device_id ------------------------------------------------------
DEVICE_LOG = os.path.join(HOME, 'devices-audit.log')
DEVICE_LINES = fixture.device_lines(NOW)
with open(DEVICE_LOG, 'w', encoding='utf-8') as fh:
    fh.write('\n'.join(DEVICE_LINES) + '\n')


def device_view(**args):
    return audit_view.overview(audit_view.clean_filters({'tz': '60', **args}), now=NOW, path=DEVICE_LOG)


dv = device_view()
rows = {(g['day'], g['action'], g['fields'].get('user'), g['fields'].get('device_id'), g['fields'].get('device')): g for g in dv['groups']}
old = [g for g in dv['groups'] if 'device_id' not in g['fields'] and g['fields'].get('user') == 'alex']
check('lines without the device field (older lines, browser sessions) still group: 3 tickets by a token are one row', len(old) == 4 and sorted(g['count'] for g in old) == [1, 1, 1, 3], [(g['action'], g['count']) for g in old])
check('...and none of them is a "new device", before or after lines that name one', all(not g['newDevice'] and not g['revokedDevice'] for g in old), [(g['day'], g['action'], g['newDevice']) for g in old])
first = rows[('2026-12-20', 'central-ticket', 'alex', '4f1c0a9be2d7', 'token')]
check("the first device an account's lines name is nothing new", first['newDevice'] is False and first['attention'] is False, first)
linked = rows[('2026-12-21', 'device-linked', 'alex', '9a3e5c7d1b20', 'Home_desktop')]
check('a second desktop linked from the address the account always used IS a new device (and no new address)', linked['newDevice'] is True and linked['newAddress'] is False and linked['attention'] is True, linked)
check('...its ticket after the linking is not new again: the same device_id', rows[('2026-12-21', 'central-ticket', 'alex', '9a3e5c7d1b20', 'token')]['newDevice'] is False)
check('two desktops nobody named, from one address, differ in device_id alone: the second is a new device', rows[('2026-12-19', 'central-ticket', 'sam', 'c05d2e8f1a36', 'token')]['newDevice'] is False and rows[('2026-12-20', 'central-ticket', 'sam', '71b9e4a0d5c2', 'token')]['newDevice'] is True)
gone = rows[('2026-12-24', 'central-ticket', 'alex', '9a3e5c7d1b20', 'token')]
check('a ticket by a device after it was revoked is marked and needs attention', gone['revokedDevice'] is True and gone['attention'] is True and gone['newDevice'] is False, gone)
check('...the other device of the account is not; nor the revoked one before its revoking', rows[('2026-12-24', 'central-ticket', 'alex', '4f1c0a9be2d7', 'token')]['revokedDevice'] is False and rows[('2026-12-21', 'central-ticket', 'alex', '9a3e5c7d1b20', 'token')]['revokedDevice'] is False)
check('a password recovery that revoked every device: a later ticket by one of them is marked', rows[('2026-12-23', 'central-ticket', 'sam', 'c05d2e8f1a36', 'token')]['revokedDevice'] is True)
check('attention=1 finds exactly them: 2 new devices, 2 revoked ones, the recovery', sorted((g['action'], g['fields']['user'], g['newDevice'], g['revokedDevice']) for g in device_view(attention='1')['groups']) == [('central-ticket', 'alex', False, True), ('central-ticket', 'sam', False, True), ('central-ticket', 'sam', True, False), ('device-linked', 'alex', True, False), ('password-recovered', 'sam', False, False)], [(g['action'], g['fields']['user']) for g in device_view(attention='1')['groups']])
check('the summary counts the new devices', dv['summary']['week']['newDevices'] == 2 and device_view()['totalEvents'] == len(DEVICE_LINES), dv['summary']['week'])
flat = audit_view.events(audit_view.clean_filters({'user': 'alex'}), path=DEVICE_LOG)
check('view=events carries the mark too', [e['revokedDevice'] for e in flat['entries']][:2] == [False, True] and all('revokedDevice' in e for e in flat['entries']))
ident = audit_view.overview(audit_view.clean_filters({}), now=NOW, path=DEVICE_LOG)
check("the identity of a ticket (the account's, the same on every device) is not what a device is", len({g['fields']['identity'] for g in ident['groups'] if g['fields'].get('user') == 'alex' and 'identity' in g['fields']}) == 1)

# --- filters ------------------------------------------------------------------------------
only = groups(f'since={NOW - 7 * DAY}&category=failure')
check('category=failure: the failed sign-ins alone', only['totalGroups'] == 1 and only['totalEvents'] == 4 and only['groups'][0]['action'] == 'sign-in-failed')
only = groups(f'since={NOW - 7 * DAY}&category=routine')
check('category=routine: the server tickets alone', only['totalEvents'] == 7 and {g['action'] for g in only['groups']} == {'central-ticket'})
only = groups(f'since={NOW - 7 * DAY}&category=signin,account')
check('two categories at once', {g['action'] for g in only['groups']} == {'sign-in', 'user-created'}, [g['action'] for g in only['groups']])
only = groups(f'since={NOW - 7 * DAY}&attention=1')
check('attention=1: the failures, the deletion and the new address - not the routine', sorted((g['action'], g['count']) for g in only['groups']) == [('central-ticket', 1), ('data-deleted', 1), ('sign-in-failed', 4)], [(g['action'], g['count']) for g in only['groups']])
only = groups(f'since={NOW - 7 * DAY}&user=jo')
check('user=jo: what happened to jo', sorted(g['action'] for g in only['groups']) == ['data-deleted', 'user-created'])
only = groups(f'since={NOW - 7 * DAY}&user=alex')
check('user=alex: what alex did and what he did to others (by=alex)', only['totalEvents'] == 9 and 'data-deleted' in {g['action'] for g in only['groups']} and 'sign-in-failed' not in {g['action'] for g in only['groups']}, only['totalEvents'])
only = groups('q=203.0.113')
check('q searches the whole line (an address prefix), case ignored', only['totalEvents'] == 5 and {g['fields']['ip'] for g in only['groups']} == {'203.0.113.50', '203.0.113.77'} and groups('q=SIGN-IN-FAILED')['totalEvents'] == 4, only['totalEvents'])
only = groups(f'since={NOW - 2 * DAY}&until={NOW - DAY}')
check('since and until bound the time', only['totalEvents'] == 9 and {g['day'] for g in only['groups']} <= {'2026-12-23', '2026-12-24'}, (only['totalEvents'], sorted({g['day'] for g in only['groups']})))
check('an unknown category is no filter', groups(f'since={NOW - 7 * DAY}&category=bogus')['totalEvents'] == 14)
check('nothing matching is an empty page, not an error', groups('q=no-such-thing-anywhere')['groups'] == [] and groups('q=no-such-thing-anywhere')['totalGroups'] == 0)

# --- the whole log, the summary -----------------------------------------------------------
whole = groups()
check('the whole log: every audit line counted, the two other lines skipped and said so', whole['totalEvents'] == EVENTS and whole['log']['events'] == EVENTS and whole['log']['skipped'] == 2, (whole['totalEvents'], whole['log']))
check('...its first and last line', whole['log']['first'].startswith('2026-10-01T08:15:00') and whole['log']['last'].startswith('2026-12-25T04:00:00'), whole['log'])
check('the accounts the filter offers: everyone who acted or was acted on', whole['users'] == ['alex', 'jo', 'sam'], whole['users'])
big = [g for g in groups('category=signin&q=step-up')['groups']]
check('a row of 250 carries its true count and the 200 latest times', len(big) == 1 and big[0]['count'] == 250 and len(big[0]['times']) == audit_view.MAX_TIMES == 200 and big[0]['times'][0] == big[0]['lastTs'], (len(big), big and big[0]['count']))
flt = audit_view.clean_filters({'category': 'failure', 'tz': '60'})
direct = audit_view.overview(flt, now=NOW)
s = direct['summary']
check('the summary: the last 24 hours', s['day'] == {'events': 5, 'failures': 0, 'attention': 2, 'users': 2, 'addresses': 2, 'newAddresses': 1, 'newDevices': 1}, s['day'])
check('...and the last 7 days, whatever the filters say', s['week'] == {'events': 14, 'failures': 4, 'attention': 6, 'users': 3, 'addresses': 4, 'newAddresses': 1, 'newDevices': 1} and direct['totalEvents'] == 4, s['week'])

# --- paging -------------------------------------------------------------------------------
total = whole['totalGroups']
seen, counted, pages = [], 0, 0
offset = 0
while True:
    page = groups(f'offset={offset}&limit=10')
    if not page['groups']:
        break
    pages += 1
    seen += [(g['day'], g['action'], json.dumps(g['fields'], sort_keys=True)) for g in page['groups']]
    counted += sum(g['count'] for g in page['groups'])
    offset += 10
    if offset >= page['totalGroups']:
        break
check(f'paging by 10 walks all {total} rows of the whole log once: no row twice, none missing', total == 72 and len(seen) == total and len(set(seen)) == total and pages == 8, (total, len(seen), len(set(seen)), pages))
check('...and the counts of all pages add up to every event', counted == EVENTS, counted)
check('...the order holds across the pages (newest day first)', [d for d, _, _ in seen] == sorted((d for d, _, _ in seen), reverse=True))
page = groups('offset=20&limit=10')
check('a page says where it is', page['offset'] == 20 and page['limit'] == 10 and page['totalGroups'] == total and len(page['groups']) == 10)
page = groups('offset=5000&limit=10')
check('an offset past the end is the last page', page['offset'] == 70 and len(page['groups']) == 2, (page['offset'], len(page['groups'])))
check('the page size is bounded (1..200), nonsense is the default', groups('limit=99999')['limit'] == 200 and groups('limit=0')['limit'] == 1 and groups('limit=abc')['limit'] == 50 and groups('offset=-4')['offset'] == 0)
check('grouping is not per page: the row of 250 is one row on its page, whatever the page size', sum(1 for d, a, _ in seen if a == 'step-up') == 1)

# --- the flat, filtered lines (the export) ------------------------------------------------
r = get(alex, f'/api/admin/audit?view=events&since={NOW - 7 * DAY}&category=routine')
flat = body(r)
check('view=events: the filtered lines themselves, newest first', flat.get('view') == 'events' and flat['total'] == 7 and len(flat['entries']) == 7 and flat['truncated'] is False and flat['entries'][0]['fields']['ip'] == '203.0.113.77' and [e['ts'] for e in flat['entries']] == sorted((e['ts'] for e in flat['entries']), reverse=True), flat.get('total'))
check('...each with its marks', flat['entries'][0]['newAddress'] is True and flat['entries'][0]['newDevice'] is True and flat['entries'][1]['newAddress'] is False and flat['entries'][0]['category'] == 'routine')
flat = body(get(alex, '/api/admin/audit?view=events&limit=10'))
check('...capped and marked truncated, with the true total', len(flat['entries']) == 10 and flat['truncated'] is True and flat['total'] == EVENTS)

# --- details ------------------------------------------------------------------------------
check('times: +0100, -0530, Z and a colon in the offset', audit_view.parse_time('2026-12-25T02:58:41+0100') == (NOW - 9 * 3600 - 79, 60) and audit_view.parse_time('2026-12-25T02:58:41-0530')[1] == -330 and audit_view.parse_time('2026-12-25T01:58:41Z') == (NOW - 9 * 3600 - 79, 0) and audit_view.parse_time('2026-12-25T02:58:41+01:00') == (NOW - 9 * 3600 - 79, 60))
check('...and what is no time', audit_view.parse_time('yesterday') is None and audit_view.parse_time('') is None and audit_view.parse_time('2026-12-25 02:58:41+0100') is None)
check('every action the server writes has a kind', all(audit_view.category(a) != 'other' for a in ['sign-in', 'sign-in-failed', 'central-ticket', 'central-ticket-rate-limited', 'step-up', 'step-up-failed', 'password-changed', 'password-reset', 'password-recovered', 'password-set', 'user-created', 'user-deleted', 'role-changed', 'session-ended', 'sessions-ended', 'device-linked', 'device-revoked', 'data-deleted', 'data-delete-refused', 'settings-saved', 'settings-fetched-with-secrets', 'sso-sign-in', 'sso-refused', 'sso-link-refused', 'sso-role-granted', 'sign-in-refused-sso-only']))
check('refusals and rate limits are failures; a deletion is a danger; a group-granted administrator a warning', audit_view.category('data-delete-refused') == 'failure' and audit_view.category('central-ticket-rate-limited') == 'failure' and audit_view.severity('user-deleted') == 'danger' and audit_view.severity('sso-role-granted') == 'warning' and audit_view.severity('an-action-of-tomorrow') == 'notice')
os.rename(LOG, LOG + '.away')
empty = groups()
check('no log yet: an empty view, not an error', empty.get('view') == 'groups' and empty['groups'] == [] and empty['log']['events'] == 0 and empty['log']['first'] is None and body(get(alex, '/api/admin/audit?view=events'))['entries'] == [])
os.rename(LOG + '.away', LOG)

# --- the client's copy (an older server) gives the same answer ----------------------------
NODE = shutil.which('node')
if not NODE:
    print('SKIP - node missing: src/utils/auditGroups.js is not compared')
else:
    legacy = body(get(alex, '/api/admin/audit?limit=2000'))['entries']
    cases = [
        {'by': 'day', 'tz': 60}, {'by': 'period', 'tz': 60}, {'by': 'day', 'tz': -600}, {'by': 'day', 'tz': None},
        {'by': 'day', 'tz': 60, 'since': NOW - 7 * DAY}, {'by': 'period', 'tz': 60, 'category': 'failure'}, {'by': 'day', 'tz': 60, 'attention': 1},
        {'by': 'day', 'tz': 60, 'user': 'alex'}, {'by': 'day', 'tz': 60, 'q': '203.0.113'}, {'by': 'day', 'tz': 60, 'since': NOW - 2 * DAY, 'until': NOW - DAY},
        {'by': 'day', 'tz': 60, 'offset': 20, 'limit': 10}, {'by': 'day', 'tz': 60, 'offset': 5000, 'limit': 10},
    ]
    script = """
      const { overviewFromEntries, eventsFromEntries } = await import(process.argv[1]);
      const { entries, cases, now } = JSON.parse((await import('node:fs')).readFileSync(0, 'utf8'));
      process.stdout.write(JSON.stringify(cases.map(({ offset = 0, limit = 50, ...flt }) => ({ overview: overviewFromEntries(entries, flt, { offset, limit, now }), events: eventsFromEntries(entries, flt) }))));
    """
    run = subprocess.run([NODE, '--input-type=module', '-e', script, 'file://' + os.path.join(REPO, 'src', 'utils', 'auditGroups.js')], input=json.dumps({'entries': legacy, 'cases': cases, 'now': NOW}), capture_output=True, text=True, timeout=60)
    theirs = json.loads(run.stdout) if run.returncode == 0 else None
    check('src/utils/auditGroups.js runs', theirs is not None, run.stderr[-300:])
    device_entries = [{'at': ln.split(' ')[0], 'action': ln.split(' ')[1], 'fields': dict(p.split('=', 1) for p in ln.split(' ')[2:])} for ln in reversed(DEVICE_LINES)]
    device_cases = [{'by': 'day', 'tz': 60}, {'by': 'period', 'tz': 60}, {'by': 'day', 'tz': 60, 'attention': 1}, {'by': 'period', 'tz': 60, 'user': 'sam'}]
    run2 = subprocess.run([NODE, '--input-type=module', '-e', script, 'file://' + os.path.join(REPO, 'src', 'utils', 'auditGroups.js')], input=json.dumps({'entries': device_entries, 'cases': device_cases, 'now': NOW}), capture_output=True, text=True, timeout=60)
    theirs2 = json.loads(run2.stdout) if run2.returncode == 0 else []
    check('src/utils/auditGroups.js runs over the device log', len(theirs2) == len(device_cases), run2.stderr[-300:])
    for case, js in zip(device_cases, theirs2):
        flt = audit_view.clean_filters(case)
        mine = json.loads(json.dumps(audit_view.overview(flt, now=NOW, path=DEVICE_LOG)))
        check(f'the client marks new and revoked devices as the server does: {case}', mine == js['overview'] and any(g['newDevice'] or g['revokedDevice'] for g in js['overview']['groups']), [k for k in mine if mine[k] != js['overview'].get(k)])
        check('...and in the flat lines', json.loads(json.dumps(audit_view.events(flt, limit=20000, path=DEVICE_LOG))) == js['events'])
    if theirs:
        for case, js in zip(cases, theirs):
            args = {k: v for k, v in case.items() if v is not None and k not in ('offset', 'limit')}
            flt = audit_view.clean_filters(args)
            mine = audit_view.overview(flt, offset=case.get('offset', 0), limit=case.get('limit', 50), now=NOW)
            mine['log']['skipped'] = 0     # (the client drops the lines that are not audit lines without counting them)
            same = json.loads(json.dumps(mine)) == js['overview']
            detail = ''
            if not same:
                for key in mine:
                    if mine[key] != js['overview'].get(key):
                        detail = f'{key}: {json.dumps(mine[key])[:120]} != {json.dumps(js["overview"].get(key))[:120]}'
                        break
            check(f'the client groups the same lines to the same answer: {case}', same, detail)
            flat_mine = audit_view.events(flt, limit=20000)
            check('...and the same flat lines', json.loads(json.dumps(flat_mine)) == js['events'], f"{flat_mine['total']} / {js['events'].get('total')}")

shutil.rmtree(TMP, ignore_errors=True)
failed = [n for n, ok in results if not ok]
print()
print(f'{len(results) - len(failed)}/{len(results)} checks passed')
sys.exit(1 if failed else 0)
