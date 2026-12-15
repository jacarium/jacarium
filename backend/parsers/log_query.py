"""
The Log Viewers' search, server-side: the text a row is matched against and the tree the viewer's search field
parses to (backend/static/diagnostics-ui.js, diagLogQuery - the grammar lives there, the server only evaluates).

    row_text(row)        the text of a row: the timestamp as the viewer shows it ("Oct 05 15:46:03") and with the
                         day unpadded ("Oct 5 15:46:03"), then the level, host, process, pid and message -
                         lower-cased, whitespace runs as one space - and, after a NUL, the timestamp as ISO
                         ("2026-10-05T15:46:03", also with a space): only a term that starts like a date
                         (2026-10...) is looked for there, so the year's digits never answer a loose "20"
                         (the same text diagLogQuery.rowText builds, so a load and the field agree)
    terms(value)         a list of plain terms (the older `query` / `exclude` parameters): normalized strings, at
                         most 20 of at most 200 characters; None when it is not a list of strings
    validate(expr)       a tree checked and normalized: (tree, None) or (None, error). A node is
                         {"op": "term", "v": text} | {"op": "and" | "or", "args": [nodes]} | {"op": "not", "arg": node};
                         at most MAX_NODES nodes, MAX_DEPTH deep, a term at most MAX_TERM characters. Plain
                         substrings only - never a pattern
    matches(tree, text)  whether the text (row_text) satisfies the tree
    has(term, text)      one term in the text (the ISO part only for a date-like term)
    keep(text, query, exclude, expr)   the three together: any of `query`, none of `exclude`, and `expr`
"""
import re

MAX_TERM = 200
MAX_NODES = 200
MAX_DEPTH = 32
MAX_LIST = 20

_PADDED_DAY = re.compile(r'^([A-Za-z]{3}) 0(\d)\b')
_DATE_TERM = re.compile(r'^\d{4}-\d\d')   # a term that starts like an ISO date: the only kind matched against the ISO timestamp


def normalize(text):
    return ' '.join(str(text).lower().replace('\0', ' ').split())


def row_text(row):
    ts = str(row.get('timestamp') or '')
    iso = str(row.get('timestamp_obj') or '')
    parts = [ts]
    unpadded = _PADDED_DAY.sub(r'\1 \2', ts)
    if unpadded != ts:
        parts.append(unpadded)
    for key in ('severity', 'hostname', 'process', 'pid', 'message'):
        parts.append(str(row.get(key) or ''))
    text = normalize(' '.join(parts))
    if not iso:
        return text
    return text + '\0' + normalize(iso) + ((' ' + normalize(iso.replace('T', ' ', 1))) if 'T' in iso[1:] else '')


def has(term, text):
    i = text.find(term)
    if i < 0:
        return False
    if _DATE_TERM.match(term):
        return True
    cut = text.find('\0')
    return cut < 0 or i < cut


def terms(value):
    value = value or []
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list) or any(not isinstance(t, str) for t in value):
        return None
    return [t for t in (normalize(t)[:MAX_TERM] for t in value) if t][:MAX_LIST]


def validate(expr):
    if expr is None:
        return None, None
    count = [0]

    def check(node, depth):
        count[0] += 1
        if count[0] > MAX_NODES:
            raise ValueError(f'the search has more than {MAX_NODES} terms')
        if depth > MAX_DEPTH:
            raise ValueError('the search is nested too deeply')
        if not isinstance(node, dict):
            raise ValueError('a search node is not an object')
        op = node.get('op')
        if op == 'term':
            v = node.get('v')
            if not isinstance(v, str):
                raise ValueError('a search term is not a string')
            v = normalize(v)
            if not v or len(v) > MAX_TERM:
                raise ValueError(f'a search term is empty or longer than {MAX_TERM} characters')
            return {'op': 'term', 'v': v}
        if op == 'not':
            return {'op': 'not', 'arg': check(node.get('arg'), depth + 1)}
        if op in ('and', 'or'):
            args = node.get('args')
            if not isinstance(args, list) or not args:
                raise ValueError(f'"{op}" needs a list of terms')
            return {'op': op, 'args': [check(a, depth + 1) for a in args]}
        raise ValueError('a search node is not one of term, and, or, not')

    try:
        return check(expr, 0), None
    except ValueError as e:
        return None, str(e)


def matches(tree, text):
    op = tree['op']
    if op == 'term':
        return has(tree['v'], text)
    if op == 'not':
        return not matches(tree['arg'], text)
    if op == 'and':
        return all(matches(a, text) for a in tree['args'])
    return any(matches(a, text) for a in tree['args'])


def keep(text, query=None, exclude=None, expr=None):
    if query and not any(has(t, text) for t in query):
        return False
    if exclude and any(has(t, text) for t in exclude):
        return False
    if expr is not None and not matches(expr, text):
        return False
    return True
