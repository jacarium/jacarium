"""
What a client is told when something unexpected failed.

The text of an exception the app did not write itself (a library's message,
a path on the server, a fragment of another service's answer) is for the
log, not for the JSON answer: in the browser deployment the reader is any
signed-in user, not the machine's owner. ``client_error`` writes the
exception with its traceback to the backend log under a short id and returns
the sentence the client gets instead - the route's own description of what
failed, the HTTP status of an upstream service when the exception carries
one, and the id to find the log entry with.

Messages the app writes for the user on purpose (a refused path, a missing
setting, a validation error) are not unexpected and do not go through here:
raise ``PublicError`` (or one of the modules' own refusal classes) and
return its text.

This module imports nothing of the app, so every blueprint can use it.
"""
import secrets
import sys
import traceback


class PublicError(ValueError):
    """An error whose message the app wrote for the user: safe to return as it is."""


def _chain(exc):
    """`exc` and what it was raised from or while handling (a wrapper keeps the cause's kind), at most five deep."""
    seen = []
    while exc is not None and exc not in seen and len(seen) < 5:
        seen.append(exc)
        exc = exc.__cause__ or exc.__context__
    return seen


def upstream_status(exc):
    """The HTTP status an upstream service answered with, when `exc` (or its cause) carries one (else None)."""
    for link in _chain(exc):
        status = _own_status(link)
        if status:
            return status
    return None


def _own_status(exc):
    candidates = (
        getattr(exc, 'status_code', None),                          # anthropic / openai SDK errors
        getattr(getattr(exc, 'resp', None), 'status', None),        # googleapiclient HttpError
        getattr(getattr(exc, 'response', None), 'status_code', None),   # requests HTTPError
        getattr(exc, 'code', None),                                 # google.api_core, urllib HTTPError
    )
    for value in candidates:
        if isinstance(value, bool):
            continue
        if isinstance(value, int) and 100 <= value <= 599:
            return value
        if isinstance(value, str) and value.isdigit() and 100 <= int(value) <= 599:
            return int(value)
    return None


def _cause(exc):
    """A fixed phrase for a few well-known kinds of failure (never the exception's own text), or ''."""
    for link in _chain(exc):
        phrase = _own_cause(link)
        if phrase:
            return phrase
    return ''


def _own_cause(exc):
    names = {cls.__name__ for cls in type(exc).__mro__}
    if isinstance(exc, TimeoutError) or any('Timeout' in name for name in names):
        return 'it timed out'
    if any('Authentication' in name for name in names):
        return 'authentication failed'
    if isinstance(exc, PermissionError):
        return 'permission was denied'
    if isinstance(exc, FileNotFoundError):
        return 'a file or program it needs was not found'
    if isinstance(exc, ConnectionError) or any('ConnectionError' in name or 'ConnectError' in name for name in names):
        return 'the connection failed'
    return ''


def client_error(exc, public_message, tag='Backend'):
    """
    Log `exc` (with its traceback) and return the message for the client.

    `public_message` is the route's own sentence, without a full stop
    ("Could not read the calendars"). Nothing of str(exc) is in the result:
    only the route's sentence, a fixed phrase for a well-known kind of
    failure, an upstream HTTP status, and the id of the log entry.
    """
    error_id = secrets.token_hex(4)
    try:
        detail = ''.join(traceback.format_exception(type(exc), exc, exc.__traceback__)).rstrip()
    except Exception:  # noqa: BLE001 - a broken __str__ must not hide the failure
        detail = f'{type(exc).__name__} (its text could not be formatted)'
    print(f'[{tag} Error] id {error_id}: {public_message}\n{detail}', file=sys.stderr, flush=True)
    status = upstream_status(exc)
    cause = _cause(exc)
    reached = f' (HTTP {status})' if status else (f': {cause}' if cause else '')
    return f'{public_message}{reached}. Error id {error_id}: the details are in the backend log.'


def public_text(exc, public_message, tag='Backend'):
    """str(exc) when the app wrote it for the user (a PublicError), else client_error()."""
    if isinstance(exc, PublicError):
        return str(exc)
    return client_error(exc, public_message, tag)
