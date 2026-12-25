"""
The audit log as an administrator reads it (Settings > Audit): the whole of
``accounts-audit.log`` grouped, filtered, summarised and paged on the server,
so a count, a "first seen" or a "new address" is true for the whole log and
not only for the lines a page happened to load.

    overview(...)   the grouped view (GET /api/admin/audit?view=groups)
    events(...)     the filtered lines, flat (…?view=events; the export)

A group is every line that says the same thing (the same action and the very
same fields: who, by whom, from which address, which device), within
one day (``by='day'``) or over the whole filtered period (``by='period'``).

Keep the rules here in step with src/utils/auditGroups.js, the client's own
copy for a server that is older than this view (tests/audit_view.test.py and
tests/audit-settings-ui.test.mjs hold the two against the same fixture).
"""
import calendar
import time

import accounts

CATEGORIES = ('signin', 'failure', 'account', 'data', 'routine', 'other')
SEVERITIES = ('danger', 'warning', 'notice', 'info', 'routine')

_SIGNIN = {'sign-in', 'sso-sign-in', 'sso-confirmed', 'step-up'}
_ROUTINE = {'central-ticket', 'central-ticket-unlogged'}
_DATA = {'data-deleted', 'settings-saved', 'settings-fetched-with-secrets'}
_ACCOUNT_PREFIXES = ('user-', 'role-', 'password-', 'sso-', 'device-', 'session-', 'sessions-')
_DANGER = {'data-deleted', 'user-deleted'}
_WARNING = {'password-recovered', 'sso-role-granted', 'settings-fetched-with-secrets', 'central-ticket-unlogged'}
# where an account was used from: the events whose address and device are compared with the account's earlier ones
_PRESENCE = {'sign-in', 'sso-sign-in', 'sso-user-created', 'central-ticket', 'device-linked'}

MAX_TIMES = 200        # the individual times a group carries (its count is always the true one)
MAX_PAGE = 200
MAX_EVENTS = 20000


def is_failure(action):
    return 'failed' in action or 'refused' in action or 'rate-limited' in action


def category(action):
    if is_failure(action):
        return 'failure'
    if action in _ROUTINE:
        return 'routine'
    if action in _SIGNIN:
        return 'signin'
    if action in _DATA:
        return 'data'
    if action.startswith(_ACCOUNT_PREFIXES):
        return 'account'
    return 'other'


def severity(action):
    if action in _DANGER:
        return 'danger'
    if is_failure(action) or action in _WARNING:
        return 'warning'
    cat = category(action)
    return {'routine': 'routine', 'signin': 'info'}.get(cat, 'notice')


def parse_time(stamp):
    """(epoch seconds, the line's own UTC offset in minutes) of '2026-12-25T02:58:41+0100'; None when it is not one."""
    try:
        base = calendar.timegm((int(stamp[0:4]), int(stamp[5:7]), int(stamp[8:10]), int(stamp[11:13]), int(stamp[14:16]), int(stamp[17:19]), 0, 0, 0))
        if stamp[4] != '-' or stamp[10] != 'T':
            return None
        rest = stamp[19:].replace(':', '')
        if rest in ('', 'Z'):
            # no offset written (a platform without %z): the server's own clock
            if rest == 'Z':
                return base, 0
            local = time.mktime(time.strptime(stamp[:19], '%Y-%m-%dT%H:%M:%S'))
            return int(local), int(round((base - local) / 60))
        sign = {'+': 1, '-': -1}[rest[0]]
        offset = sign * (int(rest[1:3]) * 60 + int(rest[3:5] or 0))
        return base - offset * 60, offset
    except (ValueError, IndexError, KeyError, OverflowError):
        return None


def read_entries(path=None):
    """Every line of the log, oldest first: {at, ts, offset, action, fields, line}; (entries, lines skipped)."""
    entries, skipped = [], 0
    try:
        with open(path or accounts.audit_log_path(), 'r', encoding='utf-8', errors='replace') as fh:
            for raw in fh:
                line = raw.rstrip('\n')
                parts = line.split(' ')
                if len(parts) < 2 or not parts[1]:
                    skipped += bool(line.strip())
                    continue
                parsed = parse_time(parts[0])
                if not parsed:
                    skipped += 1
                    continue
                fields = {}
                for part in parts[2:]:
                    if '=' in part:
                        k, v = part.split('=', 1)
                        fields[k] = v
                entries.append({'at': parts[0], 'ts': parsed[0], 'offset': parsed[1], 'action': parts[1], 'fields': fields, 'line': line})
    except OSError:
        pass
    entries.sort(key=lambda e: e['ts'])   # (stable: a clock set back does not break "first seen")
    return entries, skipped


def mark_new(entries):
    """Flag the first time an account is used from an address, or by a device, it was never used from before
    (its very first address and device are nothing new: there is nothing to compare them with), and whatever a
    device does after it was revoked.

    A device is what a line names with ``device_id`` (accounts.device_ref: a linked desktop's device token, the
    same in 'device-linked', 'central-ticket' and 'device-revoked'). A line without it - a browser session, or
    one written before the field existed - says nothing about the device and is never a "new device"; the
    ``identity`` of a ticket is the account's, the same on every device, and is not compared."""
    addresses, devices, revoked = {}, {}, {}
    for e in entries:
        e['newAddress'] = e['newDevice'] = e['revokedDevice'] = False
        f = e['fields']
        user = f.get('user')
        if not user:
            continue
        device = f.get('device_id')
        if e['action'] == 'device-revoked':
            if device:
                revoked.setdefault(user, set()).add(device)
            continue
        if e['action'] == 'password-recovered' and f.get('devices_revoked', '0') != '0':
            revoked.setdefault(user, set()).update(devices.get(user, ()))     # (every device the account had)
            continue
        if e['action'] not in _PRESENCE:
            continue
        ip = f.get('ip')
        if ip:
            seen = addresses.setdefault(user, set())
            e['newAddress'] = bool(seen) and ip not in seen
            seen.add(ip)
        if device:
            seen = devices.setdefault(user, set())
            e['newDevice'] = bool(seen) and device not in seen
            seen.add(device)
            e['revokedDevice'] = device in revoked.get(user, ())


def needs_attention(e):
    return severity(e['action']) in ('danger', 'warning') or e.get('newAddress') or e.get('newDevice') or e.get('revokedDevice')


def _int(value, default=None):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def clean_filters(args):
    """The filters of a request, from its query: unknown values fall back to "no filter"."""
    get = args.get
    cats = [c for c in str(get('category') or '').split(',') if c in CATEGORIES]
    tz = _int(get('tz'))
    return {
        'since': _int(get('since')),
        'until': _int(get('until')),
        'categories': cats,
        'attention': str(get('attention') or '') in ('1', 'true'),
        'user': str(get('user') or '')[:200],
        'q': str(get('q') or '').strip().lower()[:200],
        'by': 'period' if get('by') == 'period' else 'day',
        'tz': tz if tz is not None and -900 <= tz <= 900 else None,
    }


def matches(e, flt):
    if flt.get('since') is not None and e['ts'] < flt['since']:
        return False
    if flt.get('until') is not None and e['ts'] > flt['until']:
        return False
    if flt.get('categories') and category(e['action']) not in flt['categories']:
        return False
    if flt.get('attention') and not needs_attention(e):
        return False
    if flt.get('user') and flt['user'] not in (e['fields'].get('user'), e['fields'].get('by')):
        return False
    if flt.get('q') and flt['q'] not in e['line'].lower():
        return False
    return True


def day_of(e, tz=None):
    """The calendar day of an entry, in the reader's time zone (minutes east of UTC) or else as the server wrote it."""
    offset = e['offset'] if tz is None else tz
    return time.strftime('%Y-%m-%d', time.gmtime(e['ts'] + offset * 60))


def group(entries, by='day', tz=None):
    """Groups of identical events, newest group first."""
    groups = {}
    for e in entries:
        day = day_of(e, tz) if by == 'day' else None
        key = (day, e['action'], tuple(sorted(e['fields'].items())))
        g = groups.get(key)
        if g is None:
            g = groups[key] = {
                'day': day, 'action': e['action'], 'category': category(e['action']), 'severity': severity(e['action']),
                'fields': e['fields'], 'count': 0, 'first': e['at'], 'firstTs': e['ts'], 'last': e['at'], 'lastTs': e['ts'],
                'times': [], 'newAddress': False, 'newDevice': False, 'revokedDevice': False,
            }
        g['count'] += 1
        g['last'], g['lastTs'] = e['at'], e['ts']     # (entries come oldest first)
        g['times'].append(e['ts'])
        g['newAddress'] = g['newAddress'] or e.get('newAddress', False)
        g['newDevice'] = g['newDevice'] or e.get('newDevice', False)
        g['revokedDevice'] = g['revokedDevice'] or e.get('revokedDevice', False)
    out = sorted(groups.values(), key=lambda g: (g['day'] or '', g['lastTs']), reverse=True)
    for g in out:
        g['attention'] = g['severity'] in ('danger', 'warning') or g['newAddress'] or g['newDevice'] or g['revokedDevice']
        g['times'] = g['times'][::-1][:MAX_TIMES]
    return out


def summarise(entries, now):
    """What happened in the last 24 hours and the last 7 days, whatever the filters say."""
    def window(seconds):
        rows = [e for e in entries if now - seconds <= e['ts']]
        return {
            'events': len(rows),
            'failures': sum(1 for e in rows if is_failure(e['action'])),
            'attention': sum(1 for e in rows if needs_attention(e)),
            'users': len({e['fields']['user'] for e in rows if e['fields'].get('user')}),
            'addresses': len({e['fields']['ip'] for e in rows if e['fields'].get('ip')}),
            'newAddresses': sum(1 for e in rows if e.get('newAddress')),
            'newDevices': sum(1 for e in rows if e.get('newDevice')),
        }
    return {'day': window(86400), 'week': window(7 * 86400)}


def _load(path=None):
    entries, skipped = read_entries(path)
    mark_new(entries)
    return entries, skipped


def overview(flt, offset=0, limit=50, now=None, path=None):
    entries, skipped = _load(path)
    now = int(time.time()) if now is None else now
    chosen = [e for e in entries if matches(e, flt)]
    groups = group(chosen, flt.get('by', 'day'), flt.get('tz'))
    limit = max(1, min(_int(limit, 50), MAX_PAGE))
    offset = max(0, _int(offset, 0))
    if offset >= len(groups) and groups:
        offset = ((len(groups) - 1) // limit) * limit     # past the end (the log was filtered meanwhile): the last page
    names = set()
    for e in entries:
        names.update(v for v in (e['fields'].get('user'), e['fields'].get('by')) if v)
    return {
        'view': 'groups',
        'now': now,
        'by': flt.get('by', 'day'),
        'summary': summarise(entries, now),
        'groups': groups[offset:offset + limit],
        'offset': offset,
        'limit': limit,
        'totalGroups': len(groups),
        'totalEvents': len(chosen),
        'users': sorted(names, key=str.lower)[:500],
        'log': {'events': len(entries), 'skipped': skipped, 'first': entries[0]['at'] if entries else None, 'last': entries[-1]['at'] if entries else None},
    }


def events(flt, limit=5000, path=None):
    """The filtered lines themselves, newest first (what the export writes)."""
    entries, _ = _load(path)
    chosen = [e for e in entries if matches(e, flt)][::-1]
    limit = max(1, min(_int(limit, 5000), MAX_EVENTS))
    rows = [{'at': e['at'], 'ts': e['ts'], 'action': e['action'], 'category': category(e['action']), 'severity': severity(e['action']),
             'fields': e['fields'], 'newAddress': e['newAddress'], 'newDevice': e['newDevice'], 'revokedDevice': e['revokedDevice']} for e in chosen[:limit]]
    return {'view': 'events', 'entries': rows, 'total': len(chosen), 'truncated': len(chosen) > limit}
