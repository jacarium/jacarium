#!/usr/bin/env python3
"""
Guards which central-server tickets reach the audit log (backend/auth.py
central_ticket(), backend/accounts.py AuditOnce):
  - a ticket is audited once an hour per account, ADDRESS and DEVICE - the
    same combination again within the hour is not, another address or a
    linked desktop is, so Settings > Audit can call it a new address or a
    new device;
  - a linked desktop is named in the line: device=token with device_id (a
    digest of the token RECORD's id: accounts.device_ref) and device_name
    (sanitised, capped); the identity is the account's and the same on
    every device, so a SECOND desktop behind the same address is told apart
    by device_id alone - logged on its own, and a new device in Settings >
    Audit; a browser session has no such id (device=session);
  - 'device-linked' and 'device-revoked' (by the owner or an administrator)
    carry the same device_id, so a ticket by a device after its revoking
    would be marked;
  - no secret in the log: neither a token, its hash, the token record's id
    (what the revoke route takes) nor a ticket; a device name cannot forge
    a line or a field;
  - neither the log nor the memory can be flooded by an account that changes
    its address, or its device, every time: at most 20 combinations per account and hour are
    logged, the first one over it once as 'central-ticket-unlogged' (a
    warning that needs attention), the rest not at all - the tickets
    themselves are still issued; another account is not affected;
  - AuditOnce itself: the window, the bound per owner, 'overflow' once per
    window, the bound on the owners remembered (the one unseen longest goes);
  - the severity rules: 'settings-fetched-with-secrets' and
    'central-ticket-unlogged' need attention, on the server and in the
    client's copy (src/utils/auditGroups.js) alike; 'step-up' stays a sign-in.

Flask test client over https://console.test, synthetic accounts, documentation
addresses. Run: backend/venv/bin/python tests/central_ticket_audit.test.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
BACKEND = os.path.join(REPO, 'backend')
TMP = tempfile.mkdtemp(prefix='jacarium-ticket-audit-')
HOME = os.path.join(TMP, 'data')
os.makedirs(HOME)
os.environ['HOME'] = HOME
os.environ['JACARIUM_AUTH_MODE'] = 'accounts'
os.environ['JACARIUM_REPORTS_ROOT'] = os.path.join(HOME, 'reports')
os.environ['JACARIUM_KNOWN_HOSTS'] = os.path.join(HOME, '.ssh', 'known_hosts')
os.environ['JACARIUM_CENTRAL_PATH'] = '/central'
os.environ['JACARIUM_CENTRAL_TICKET_KEY'] = 'ab' * 32      # a test key, never a real one
os.environ.pop('JACARIUM_ENV_FILE', None)
os.environ.pop('JACARIUM_ACCOUNTS_DB', None)
sys.path.insert(0, BACKEND)
os.chdir(BACKEND)
import app as app_module  # noqa: E402
import accounts  # noqa: E402
import audit_view  # noqa: E402
import auth  # noqa: E402

BASE = 'https://console.test'
HDR = {'X-Requested-With': 'Jacarium'}
LOG = os.path.join(HOME, 'accounts-audit.log')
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


def post(c, path, payload=None, headers=None):
    return c.post(path, json=payload or {}, headers={**HDR, **(headers or {})}, base_url=BASE)


def ticket(c, ip, headers=None):
    return post(c, '/api/auth/central-ticket', headers={'X-Forwarded-For': ip, **(headers or {})})


def lines(action, user):
    try:
        return [ln for ln in open(LOG, encoding='utf-8').read().splitlines() if ln.split(' ')[1] == action and f'user={user} ' in ln + ' ']
    except OSError:
        return []


code = open(os.path.join(HOME, 'setup-code')).read().strip()
alex = client('alex-laptop')
check('the administrator exists', post(alex, '/api/auth/setup', {'setupCode': code, 'username': 'alex', 'password': 'alexs password', 'displayName': 'Alex'}).status_code == 201)
post(alex, '/api/admin/users', {'username': 'sam', 'password': 'sams password 1', 'displayName': 'Sam'})
sam = client('sam-phone')
check('a user signs in', post(sam, '/api/auth/login', {'username': 'sam', 'password': 'sams password 1'}).status_code == 200)
device = body(post(alex, '/api/auth/devices', {'name': 'Work laptop'}))
DEV = {'Authorization': f'Bearer {device["token"]}'}
REF = accounts.device_ref(device['id'])


def fields(line):
    return dict(p.split('=', 1) for p in line.split(' ')[2:] if '=' in p)


# --- once an hour per account, address and device ----------------------------------------
r = ticket(alex, '192.0.2.10')
check('a signed-in user gets a ticket', r.status_code == 200 and body(r).get('ticket'), r.status_code)
check('...audited: who, the identity, the address, the kind', len(lines('central-ticket', 'alex')) == 1 and ' ip=192.0.2.10 device=session' in lines('central-ticket', 'alex')[0] and 'identity=alex@account-' in lines('central-ticket', 'alex')[0], lines('central-ticket', 'alex'))
for _ in range(5):
    ticket(alex, '192.0.2.10')
check('the same account, address and device again within the hour: not audited again', len(lines('central-ticket', 'alex')) == 1)
r = ticket(alex, '203.0.113.77')
check('a ticket from ANOTHER address within the hour is audited', r.status_code == 200 and len(lines('central-ticket', 'alex')) == 2 and ' ip=203.0.113.77 device=session' in lines('central-ticket', 'alex')[1], lines('central-ticket', 'alex'))
ticket(alex, '203.0.113.77')
ticket(alex, '192.0.2.10')
check('...each of the two once', len(lines('central-ticket', 'alex')) == 2)
r = ticket(client('alex-desktop'), '192.0.2.10', DEV)
check('a linked desktop (device token) from a known address is another device: audited', r.status_code == 200 and len(lines('central-ticket', 'alex')) == 3 and ' ip=192.0.2.10 device=token' in lines('central-ticket', 'alex')[2], lines('central-ticket', 'alex')[-1:])
ticket(client('alex-desktop'), '192.0.2.10', DEV)
check('...once', len(lines('central-ticket', 'alex')) == 3)
named = fields(lines('central-ticket', 'alex')[2])
check('...the line names the device: a 12-digit reference and its name', named.get('device') == 'token' and named.get('device_id') == REF and len(REF) == 12 and all(c in '0123456789abcdef' for c in REF) and named.get('device_name') == 'Work_laptop', named)
check("...a browser session's line names none", 'device_id' not in fields(lines('central-ticket', 'alex')[0]) and 'device_name' not in fields(lines('central-ticket', 'alex')[0]))
check('the linking carries the same reference', [fields(ln).get('device_id') for ln in lines('device-linked', 'alex')] == [REF] and fields(lines('device-linked', 'alex')[0]).get('device') == 'Work_laptop', lines('device-linked', 'alex'))

# --- a second linked desktop behind the same address ---------------------------------------
second = body(post(alex, '/api/auth/devices', {'name': 'Home desktop'}))
DEV2 = {'Authorization': f'Bearer {second["token"]}'}
REF2 = accounts.device_ref(second['id'])
r = ticket(client('alex-desktop'), '192.0.2.10', DEV2)
both = [fields(ln) for ln in lines('central-ticket', 'alex')]
check('a SECOND linked desktop from the same address is logged on its own', r.status_code == 200 and len(both) == 4 and both[3].get('device_id') == REF2 != REF and both[3].get('device_name') == 'Home_desktop' and both[3]['ip'] == '192.0.2.10', both[-1:])
check('...the identity is the same on both (the account\'s): the reference alone tells them apart', both[2]['identity'] == both[3]['identity'] and both[2]['device'] == both[3]['device'] == 'token')
for _ in range(3):
    ticket(client('alex-desktop'), '192.0.2.10', DEV2)
    ticket(client('alex-desktop'), '192.0.2.10', DEV)
check('...each of the two desktops once an hour', len(lines('central-ticket', 'alex')) == 4)
view = audit_view.overview(audit_view.clean_filters({'user': 'alex', 'by': 'period'}))
marks = {(g['action'], g['fields'].get('device_id'), g['fields']['ip']): g['newDevice'] for g in view['groups'] if g['fields'].get('device_id')}
check('Settings > Audit: the first desktop is nothing new, the second IS a new device (at its linking), from a known address', marks.get(('device-linked', REF, '127.0.0.1')) is False and marks.get(('central-ticket', REF, '192.0.2.10')) is False and marks.get(('device-linked', REF2, '127.0.0.1')) is True and not any(g['newAddress'] for g in view['groups'] if g['fields'].get('device_id') == REF2 and g['action'] == 'central-ticket'), marks)
check('...and no session line is a new device', not any(g['newDevice'] for g in view['groups'] if not g['fields'].get('device_id')))

# --- revoking: the same reference, by the owner and by an administrator --------------------
r = alex.delete(f"/api/auth/devices/{second['id']}", headers=HDR, base_url=BASE)
gone = [fields(ln) for ln in lines('device-revoked', 'alex')]
check('the owner revokes the second desktop: the line carries its reference and name', r.status_code == 200 and len(gone) == 1 and gone[0].get('device_id') == REF2 and gone[0].get('device_name') == 'Home_desktop' and gone[0].get('by') == 'alex', gone)
check('...a revoked desktop gets no ticket (401) and no line', ticket(client('alex-desktop'), '192.0.2.10', DEV2).status_code == 401 and len(lines('central-ticket', 'alex')) == 4)
with open(LOG, 'a', encoding='utf-8') as fh:      # what the log would hold had it got one all the same
    fh.write(lines('central-ticket', 'alex')[3].replace(lines('central-ticket', 'alex')[3].split(' ')[0], '2099-01-01T00:00:00+0000') + '\n')
late = [g for g in audit_view.overview(audit_view.clean_filters({'user': 'alex', 'attention': '1'}))['groups'] if g['revokedDevice']]
check('...and had it got one, Settings > Audit would mark it: a revoked device, needing attention', len(late) == 1 and late[0]['fields']['device_id'] == REF2 and late[0]['attention'] is True, late)
with open(LOG, encoding='utf-8') as fh:
    kept = [ln for ln in fh.read().splitlines() if not ln.startswith('2099-')]
with open(LOG, 'w', encoding='utf-8') as fh:
    fh.write('\n'.join(kept) + '\n')
sams = body(post(sam, '/api/auth/devices', {'name': 'Sams tablet'}))
sam_id = body(sam.get('/api/auth/me', base_url=BASE))['user']['id']
r = alex.delete(f"/api/admin/users/{sam_id}/devices/{sams['id']}", headers=HDR, base_url=BASE)
gone = [fields(ln) for ln in lines('device-revoked', 'sam')]
check("an administrator revokes a user's device: the same reference as its linking, and by whom", r.status_code == 200 and len(gone) == 1 and gone[0].get('device_id') == accounts.device_ref(sams['id']) == fields(lines('device-linked', 'sam')[0]).get('device_id') and gone[0].get('by') == 'alex' and gone[0].get('device_name') == 'Sams_tablet', (r.status_code, gone))

# --- no secret in the log; a name cannot forge a line --------------------------------------
forged = 'Den  PC\n2026-01-01T00:00:00+0000 user-deleted user=alex by=sam\r\u2028x=1\ty ' + 'n' * 80
third = body(post(sam, '/api/auth/devices', {'name': forged[:60]}))
ticket(client('sam-desktop'), '192.0.2.44', {'Authorization': f'Bearer {third["token"]}'})
post(sam, '/api/auth/devices', {'name': 12345})
post(sam, '/api/auth/devices', {'name': ''})
raw = open(LOG, encoding='utf-8').read()
check('a device name with line breaks and spaces forges no line and no field', not lines('user-deleted', 'alex') and all(len(ln.split(' ')[0]) == 24 and ln.split(' ')[1] in ('sign-in', 'user-created', 'device-linked', 'device-revoked', 'central-ticket') for ln in raw.splitlines()) and '\r' not in raw and '\u2028' not in raw, [ln for ln in raw.splitlines() if 'Den' in ln])
sam_ticket = fields(lines('central-ticket', 'sam')[0])
check('...it is one word, capped at 40', sam_ticket.get('device_name', '').startswith('Den__PC2026-01-01T00:00:00+0000_user-del') and len(sam_ticket['device_name']) == 40 and set(sam_ticket) == {'user', 'identity', 'ip', 'device', 'device_id', 'device_name'}, sam_ticket)
check('...a device without a name is "device"', [fields(ln)['device'] for ln in lines('device-linked', 'sam')][-2:] == ['device', 'device'], lines('device-linked', 'sam')[-2:])
secrets_seen = []
for made in (device, second, sams, third):
    for label, value in (('token', made['token']), ('token without its prefix', made['token'][4:]), ('token hash', accounts._token_hash(made['token'])), ('token record id', made['id'])):
        if value in raw:
            secrets_seen.append(label)
check('no token, token hash or token record id is in the audit log', not secrets_seen and 'scd_' not in raw and 'Bearer' not in raw, secrets_seen)
import sqlite3  # noqa: E402
db = sqlite3.connect(accounts.db_path())
stored = [row[0] for row in db.execute('SELECT token_hash FROM device_tokens')] + [row[0] for row in db.execute('SELECT id FROM sessions')]
db.close()
check('...nor any stored token or session hash, whole or as the reference', len(stored) >= 6 and not any(h in raw or h[:12] in raw for h in stored))
check('the reference is one-way: not the id, a part of it, or a digest of the token', REF not in device['id'].replace('-', '') and REF != accounts._token_hash(device['token'])[:12] and accounts.device_ref(device['id']) == REF != REF2)
check('accounts.audit itself keeps any value to one word on one line', accounts.audit('test-line', user='a b', note='x\ny=z\u2029w\x85v').split(' ')[1:] == ['test-line', 'user=a_b', 'note=xy=zwv'])
with open(LOG, encoding='utf-8') as fh:
    kept = [ln for ln in fh.read().splitlines() if ' test-line ' not in ln]
with open(LOG, 'w', encoding='utf-8') as fh:
    fh.write('\n'.join(kept) + '\n')
auth.ticket_audit.reset()
ticket(alex, '192.0.2.10'), ticket(alex, '203.0.113.77'), ticket(client('alex-desktop'), '192.0.2.10', DEV)
r = ticket(sam, '192.0.2.10')
check('another account from the same address is audited on its own', r.status_code == 200 and len(lines('central-ticket', 'sam')) == 2, lines('central-ticket', 'sam'))
view = audit_view.overview(audit_view.clean_filters({'user': 'alex', 'category': 'routine', 'by': 'period'}))
marks = {g['fields']['ip'] + '/' + g['fields']['device']: g['newAddress'] for g in view['groups']}
check('Settings > Audit sees the second address as new', marks.get('203.0.113.77/session') is True and marks.get('192.0.2.10/token') is False, marks)
check('the ticket itself is never in the log', body(r)['ticket'] not in open(LOG).read())

# --- an account that changes its address every time cannot flood the log -----------------
BOUND = auth.TICKET_AUDIT_COMBINATIONS
before_alex = len(lines('central-ticket', 'alex'))
EARLIER = len(lines('central-ticket', 'sam')) - 1      # sam's lines of before this hour's window (the limiter was reset above)
answers = [ticket(sam, f'198.51.100.{i}').status_code for i in range(1, 101)]
check('100 tickets from 100 addresses are all issued', answers == [200] * 100, sorted(set(answers)))
check(f'...but only {BOUND} combinations of the account are logged in the hour', BOUND == 20 and len(lines('central-ticket', 'sam')) - EARLIER == BOUND, len(lines('central-ticket', 'sam')))
more = lines('central-ticket-unlogged', 'sam')
check('...and ONE line says that more followed (the first address over the bound)', len(more) == 1 and f' ip=198.51.100.{BOUND} ' in more[0] and 'reason=more-than-20-addresses-or-devices-in-an-hour' in more[0], more)
ticket(sam, '198.51.100.200')
ticket(sam, '192.0.2.10')
check('...nothing more for that account in the hour, known address or not', len(lines('central-ticket', 'sam')) - EARLIER == BOUND and len(lines('central-ticket-unlogged', 'sam')) == 1)
owners, keys = auth.ticket_audit.size()
check('the memory is bounded too: two accounts, at most 20 combinations each', owners == 2 and keys == 3 + BOUND, (owners, keys))
ticket(alex, '203.0.113.99')
check('another account is not affected by the flood', len(lines('central-ticket', 'alex')) == before_alex + 1)
flood = audit_view.overview(audit_view.clean_filters({'user': 'sam', 'attention': '1', 'by': 'period'}))
check("the 'more followed' line needs attention in Settings > Audit", any(g['action'] == 'central-ticket-unlogged' and g['severity'] == 'warning' and g['attention'] for g in flood['groups']), [g['action'] for g in flood['groups']])

# --- ...nor can an account that links a new device every time -----------------------------
post(alex, '/api/admin/users', {'username': 'jo', 'password': 'jos password 12', 'displayName': 'Jo'})
jo = client('jo-laptop')
post(jo, '/api/auth/login', {'username': 'jo', 'password': 'jos password 12'})
many = [body(post(jo, '/api/auth/devices', {'name': f'Desktop {i}'}))['token'] for i in range(1, 31)]
answers = [ticket(client('jo-desktop'), '192.0.2.60', {'Authorization': f'Bearer {t}'}).status_code for t in many]
jos = [fields(ln) for ln in lines('central-ticket', 'jo')]
check(f'30 linked desktops of one account behind one address: 30 tickets, {BOUND} lines, each another device', answers == [200] * 30 and len(jos) == BOUND and len({f['device_id'] for f in jos}) == BOUND and {f['ip'] for f in jos} == {'192.0.2.60'}, (sorted(set(answers)), len(jos)))
check('...and ONE line that more followed', len(lines('central-ticket-unlogged', 'jo')) == 1)
owners, keys = auth.ticket_audit.size()
check('...the memory stays bounded: three accounts, at most 20 combinations each', owners == 3 and keys == 4 + 2 * BOUND, (owners, keys))

# --- AuditOnce ---------------------------------------------------------------------------
once = accounts.AuditOnce(3600, per_owner=3, max_owners=4)
T = 1_000_000
check('AuditOnce: a combination is logged once per window', [once.check('a', 'k1', T), once.check('a', 'k1', T + 10), once.check('a', 'k1', T + 3599)] == ['log', 'skip', 'skip'])
check('...and again after the window', once.check('a', 'k1', T + 3600) == 'log')
check('...another combination at once; owners are apart', once.check('a', 'k2', T + 3601) == 'log' and once.check('b', 'k1', T + 3601) == 'log')
once.check('a', 'k3', T + 3602)
check('...over the bound per owner: overflow once, then skip', [once.check('a', 'k4', T + 3603), once.check('a', 'k5', T + 3604), once.check('a', 'k4', T + 3605)] == ['overflow', 'skip', 'skip'])
check('...a combination already logged stays known over the bound (skip, no overflow)', once.check('a', 'k2', T + 3606) == 'skip')
check('...the bound lifts as the window passes: logged again, and a later overflow is said again', once.check('a', 'k4', T + 2 * 3600 + 3603) == 'log' and [once.check('a', k, T + 2 * 3600 + 3604) for k in ('k5', 'k6', 'k7', 'k8')] == ['log', 'log', 'overflow', 'skip'])
flooded = accounts.AuditOnce(3600, per_owner=3, max_owners=4)
verdicts = [flooded.check(f'owner-{i}', f'key-{j}', T + i) for i in range(50) for j in range(10)]
owners, keys = flooded.size()
check('AuditOnce: 50 owners with 10 combinations each: 4 owners and 12 combinations are kept', owners == 4 and keys == 12 and verdicts.count('log') == 150 and verdicts.count('overflow') == 50, (owners, keys, verdicts.count('log')))
check('...the owners seen last are the ones kept', flooded.check('owner-49', 'key-0', T + 60) == 'skip' and flooded.check('owner-0', 'key-0', T + 61) == 'log')
flooded.reset()
check('...reset forgets', flooded.size() == (0, 0))

# --- the severity rules, server and client -----------------------------------------------
check('reading the settings with their secrets needs attention (a warning); it stays "Data and settings"', audit_view.severity('settings-fetched-with-secrets') == 'warning' and audit_view.category('settings-fetched-with-secrets') == 'data' and audit_view.needs_attention({'action': 'settings-fetched-with-secrets', 'fields': {}}))
check('saving settings does not; a password confirmation stays a sign-in', audit_view.severity('settings-saved') == 'notice' and audit_view.severity('step-up') == 'info' and audit_view.category('step-up') == 'signin' and audit_view.severity('step-up-failed') == 'warning')
check("'central-ticket-unlogged' is a warning among the server tickets", audit_view.severity('central-ticket-unlogged') == 'warning' and audit_view.category('central-ticket-unlogged') == 'routine' and audit_view.severity('central-ticket') == 'routine')
NODE = shutil.which('node')
if not NODE:
    print('SKIP - node missing: src/utils/auditGroups.js is not compared')
else:
    actions = ['settings-fetched-with-secrets', 'settings-saved', 'step-up', 'step-up-failed', 'central-ticket', 'central-ticket-unlogged', 'central-ticket-rate-limited', 'sign-in', 'sign-in-failed', 'data-deleted', 'user-deleted', 'password-recovered', 'sso-role-granted', 'device-linked', 'an-action-of-tomorrow']
    script = "const m = await import(process.argv[1]); const a = JSON.parse(process.argv[2]); process.stdout.write(JSON.stringify(a.map((x) => [m.categoryOf(x), m.severityOf(x), m.labelOf(x)])));"
    run = subprocess.run([NODE, '--input-type=module', '-e', script, 'file://' + os.path.join(REPO, 'src', 'utils', 'auditGroups.js'), json.dumps(actions)], capture_output=True, text=True, timeout=60)
    theirs = json.loads(run.stdout) if run.returncode == 0 else []
    mine = [[audit_view.category(a), audit_view.severity(a)] for a in actions]
    check("the client's copy gives every action the same kind and severity", [t[:2] for t in theirs] == mine, run.stderr[-200:] or [(a, t, m) for a, t, m in zip(actions, theirs, mine) if t[:2] != m])
    check('...and has words for the new line', theirs and theirs[5][2] != 'central-ticket-unlogged' and theirs[0][2] == 'Settings read with their secrets', theirs[5:6])

shutil.rmtree(TMP, ignore_errors=True)
failed = [n for n, ok in results if not ok]
print()
print(f'{len(results) - len(failed)}/{len(results)} checks passed')
sys.exit(1 if failed else 0)
