#!/usr/bin/env python3
"""
A synthetic accounts-audit.log for the audit tests (invented accounts, documentation addresses only:
192.0.2.x, 198.51.100.x, 203.0.113.x). Times are relative to `now` (epoch seconds), written at +0100.

    lines(now)                      the lines, oldest first
    device_lines(now)               another, small log: linked desktops told apart by device_id (see there)
    python audit-fixture.py <file> [now]   writes them (the live UI test)

What it holds, counted back from `now` (D = the day of `now`, which is taken at noon +0100 by the tests):
  D-24..D-85  sam signs in once a day from 198.51.100.20 (62 days: the paging)
  D-15        sam confirms a password 250 times (one group over the cap of times a group carries)
  D-24        alex signs in from 192.0.2.10 (his first address: nothing new)
  D-2         alex: 3 server tickets (session) from 192.0.2.10 (a browser session names no device)
  D-1         sam: 4 failed sign-ins from 203.0.113.50, then a sign-in from 198.51.100.20;
              alex creates the account jo; alex: 1 server ticket (session)
  D           alex: 2 server tickets from 192.0.2.10 by the linked desktop "Work laptop"; 1 from 203.0.113.77
              by another one, "Home desktop" (a new address and a new device); alex deletes jo's data
  The identity of a ticket is the account's (alex@account-1), the same on every device; a linked desktop is
  named by device_id (a digest of its token record's id, invented here) and device_name.
  and two lines that are not audit lines (skipped by the grouped view).
"""
import sys
import time

TZ = 3600
ALEX, SAM = 'alex@account-1', 'sam@account-2'
# invented device references (what backend/accounts.py device_ref gives: 12 hex digits) and names
WORK = 'device_id=4f1c0a9be2d7 device_name=Work_laptop'
HOME = 'device_id=9a3e5c7d1b20 device_name=Home_desktop'
SAM_A = 'device_id=c05d2e8f1a36 device_name=device'
SAM_B = 'device_id=71b9e4a0d5c2 device_name=device'


def stamp(ts):
    return time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime(ts + TZ)) + '+0100'


def lines(now):
    midnight = (now + TZ) // 86400 * 86400 - TZ      # 00:00 +0100 of the day of `now`
    at = lambda day, clock: midnight - day * 86400 + int(clock[0:2]) * 3600 + int(clock[3:5]) * 60 + int(clock[6:8] or 0)  # noqa: E731
    out = []
    for day in range(85, 23, -1):
        out.append((at(day, '08:15:00'), 'sign-in user=sam ip=198.51.100.20 temporary=0'))
    out.append((at(24, '09:00:00'), 'sign-in user=alex ip=192.0.2.10 temporary=0'))
    for i in range(250):
        out.append((at(15, '10:00:00') + i, 'step-up user=sam ip=198.51.100.20'))
    for clock in ('13:49:57', '20:52:17', '22:30:57'):
        out.append((at(2, clock), f'central-ticket user=alex identity={ALEX} ip=192.0.2.10 device=session'))
    for clock in ('08:50:00', '08:51:00', '08:52:00', '08:53:00'):
        out.append((at(1, clock), 'sign-in-failed user=sam ip=203.0.113.50'))
    out.append((at(1, '09:00:00'), 'sign-in user=sam ip=198.51.100.20 temporary=0'))
    out.append((at(1, '10:00:00'), 'user-created user=jo role=user by=alex'))
    out.append((at(1, '21:11:13'), f'central-ticket user=alex identity={ALEX} ip=192.0.2.10 device=session'))
    for clock in ('01:32:14', '02:58:41'):
        out.append((at(0, clock), f'central-ticket user=alex identity={ALEX} ip=192.0.2.10 device=token {WORK}'))
    out.append((at(0, '03:10:00'), f'central-ticket user=alex identity={ALEX} ip=203.0.113.77 device=token {HOME}'))
    out.append((at(0, '04:00:00'), 'data-deleted user=jo by=alex records=12 files=0'))
    out.sort(key=lambda row: row[0])
    text = [f'{stamp(ts)} {rest}' for ts, rest in out]
    text.insert(5, 'not-a-time sign-in user=nobody')
    text.insert(9, 'garbage')
    return text


def device_lines(now):
    """Linked desktops, with and without the device field (the same clock as lines()):
      D-10  alex links "alexs desktop" (an older line: no device_id); D-9: 3 tickets by it (device=token, no
            device_id) and 1 by a browser session - older lines, never a "new device"
      D-5   the first ticket that names its device (Work laptop): alex's first known device, nothing new
      D-4   alex links "Home desktop" from the address he always used: a NEW DEVICE; its ticket after is not
      D-3   a ticket by a browser session: no device named, nothing new
      D-2   alex revokes "Home desktop"; D-1: a ticket by it all the same (a REVOKED DEVICE) and one by Work laptop
      D-6   sam: a ticket by a desktop nobody named ("device"); D-5: one by a second such desktop from the same
            address (a NEW DEVICE: the two differ in device_id alone)
      D-3   sam's password is recovered on the host with every device revoked; D-2: a ticket by the first one
            (a REVOKED DEVICE)
    """
    midnight = (now + TZ) // 86400 * 86400 - TZ
    at = lambda day, clock: midnight - day * 86400 + int(clock[0:2]) * 3600 + int(clock[3:5]) * 60 + int(clock[6:8] or 0)  # noqa: E731
    alex = f'central-ticket user=alex identity={ALEX} ip=192.0.2.10'
    sam = f'central-ticket user=sam identity={SAM} ip=198.51.100.20'
    out = [
        (at(10, '09:00:00'), 'device-linked user=alex device=alexs_desktop ip=192.0.2.10'),
        (at(9, '08:00:00'), f'{alex} device=token'), (at(9, '09:00:00'), f'{alex} device=token'), (at(9, '10:00:00'), f'{alex} device=token'),
        (at(9, '11:00:00'), f'{alex} device=session'),
        (at(6, '08:00:00'), f'{sam} device=token {SAM_A}'),
        (at(5, '08:00:00'), f'{alex} device=token {WORK}'),
        (at(5, '09:00:00'), f'{sam} device=token {SAM_B}'),
        (at(4, '08:00:00'), 'device-linked user=alex device=Home_desktop device_id=9a3e5c7d1b20 ip=192.0.2.10'),
        (at(4, '08:01:00'), f'{alex} device=token {HOME}'),
        (at(3, '08:00:00'), f'{alex} device=session'),
        (at(3, '12:00:00'), 'password-recovered user=sam by=host-cli was_disabled=0 made_admin=0 devices_revoked=2'),
        (at(2, '08:00:00'), f'device-revoked user=alex by=alex {HOME}'),
        (at(2, '09:00:00'), f'{sam} device=token {SAM_A}'),
        (at(1, '08:00:00'), f'{alex} device=token {HOME}'),
        (at(1, '09:00:00'), f'{alex} device=token {WORK}'),
    ]
    out.sort(key=lambda row: row[0])
    return [f'{stamp(ts)} {rest}' for ts, rest in out]


if __name__ == '__main__':
    now = int(sys.argv[2]) if len(sys.argv) > 2 else int(time.time())
    with open(sys.argv[1], 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines(now)) + '\n')
