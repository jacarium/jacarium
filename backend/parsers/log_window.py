"""The time window of a log read: the From / To of the Log Viewer and of the Histogram, as every reader that
filters by time understands them (the streamed sosreport load and /parse_log_viewer_range, the journal's binary
search, the must-gather search, /log_histogram_stream). Standard library only.

    start_of(value) -> datetime | None     the first instant of the window, inclusive
    end_of(value)   -> datetime | None     the last instant of the window, inclusive
    InvalidWindow                          raised by parse(start, end) for a value that is no date / time

A value is "YYYY-MM-DD", "YYYY-MM-DDTHH:MM", "YYYY-MM-DDTHH:MM:SS" or "...SS.ffffff" (a space for the T is fine).

THE RULE - both ends are inclusive, and each covers the whole of the last unit it states:
    From  2026-10-20            from 2026-10-20 00:00:00.000000
    From  2026-10-20T14:00      from 14:00:00.000000
    From  2026-10-20T14:00:15   from 14:00:15.000000
    To    2026-10-20            through 2026-10-20 23:59:59.999999 (no time: the whole day)
    To    2026-10-20T14:30      through 14:30:59.999999 (the whole minute)
    To    2026-10-20T14:30:15   through 14:30:15.999999 (the whole second)
    To    2026-10-20T14:30:15.5 through 14:30:15.500000 (a fraction is taken as the instant)
so "00:00 to 23:59" is the whole day, as it is with no times at all, and a line stamped 14:30:15.250 is inside
"To 14:30:15".

THE TIME ZONE - there is none, and nothing is shifted. A log line's time is read as the line writes it: a
journal or syslog line ("Oct 20 14:00:01", no year, no zone) is the host's clock; a line with a zone
("2026-10-20T14:00:01+0200", "...Z") keeps its clock time and the zone is dropped, not converted (so it stays what
the Timestamp column shows). Only an epoch number has no clock time of its own: in a JSON line it is read as UTC
(parsers/logtime.timestamp_of), in a sosreport's audit.log (msg=audit(<epoch>...)) as the local time of the machine
the backend runs on (AuditLogParser, as it always was). The window is compared with those naive times, so From /
To are "the time the Timestamp column shows" - and a zone on a From / To value is dropped the same way. Two logs written in different zones
are therefore each filtered by their own clock, exactly as they are listed.
"""
import re
from datetime import datetime

# Matched against a value with the blanks around it already taken off (_parts) and of bounded length: one \s* before
# the zone, and nothing after it that could take the same blanks again (two of them around the optional zone made
# "2026-10-20" + n blanks + "x" cost n * n steps).
_VALUE = re.compile(r'(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?')
_MAX_VALUE_LENGTH = 64      # the longest value there is ("2026-10-20T14:30:15.123456789 +02:00") is 36 characters


class InvalidWindow(ValueError):
    pass


def _parts(value):
    """(year, month, day, hour | None, minute | None, second | None, microsecond | None) or None."""
    if not isinstance(value, str):
        return None
    value = value.strip()
    if len(value) > _MAX_VALUE_LENGTH:
        return None
    m = _VALUE.fullmatch(value)
    if not m:
        return None
    y, mo, d, h, mi, s, f = m.groups()
    return (int(y), int(mo), int(d), None if h is None else int(h), None if mi is None else int(mi),
            None if s is None else int(s), None if f is None else int(f[:6].ljust(6, '0')))


def start_of(value):
    """The window's first instant (inclusive): what is not stated is zero. None for no value or one that is no date."""
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    p = _parts(value)
    if not p:
        return None
    try:
        return datetime(p[0], p[1], p[2], p[3] or 0, p[4] or 0, p[5] or 0, p[6] or 0)
    except ValueError:
        return None


def end_of(value):
    """The window's last instant (inclusive): the end of the last unit stated - the day, the minute, the second; a
    fraction is the instant itself. None for no value or one that is no date."""
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    p = _parts(value)
    if not p:
        return None
    try:
        if p[3] is None:
            return datetime(p[0], p[1], p[2], 23, 59, 59, 999999)
        if p[5] is None:
            return datetime(p[0], p[1], p[2], p[3], p[4], 59, 999999)
        return datetime(p[0], p[1], p[2], p[3], p[4], p[5], 999999 if p[6] is None else p[6])
    except ValueError:
        return None


def parse(start, end):
    """(start, end) as datetimes, each None when not given. InvalidWindow for a value that is no date / time or an
    end before its start."""
    a = b = None
    if start not in (None, ''):
        a = start_of(start)
        if a is None:
            raise InvalidWindow('the start is not a date and time (YYYY-MM-DD, with THH:MM or THH:MM:SS)')
    if end not in (None, ''):
        b = end_of(end)
        if b is None:
            raise InvalidWindow('the end is not a date and time (YYYY-MM-DD, with THH:MM or THH:MM:SS)')
    if a and b and b < a:
        raise InvalidWindow('the end is before the start')
    return a, b
