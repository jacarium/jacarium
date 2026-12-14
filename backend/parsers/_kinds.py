"""The pieces of a page drawn by the shared kinds page (templates/tabs/_kinds.html): a list on the shared table and a
detail on the shared detail page, both drawn from what a parser says. Nothing here reads a report: the must-gather's
kinds (parsers/mustgather/_kinds.py reads them) and the sosreport's security checks (parsers/sosreport/_seccheck.py)
both describe their pages with these.

A parser hands the template {namespace: {name: object}} ('' when the page has no namespaces) with, per object:

    _row     {column key: text}                 the list's cells (the columns: page()'s)
    _sort    {column key: number}               optional: what a column sorts by when it is not its text
    _state   {'kind', 'text', 'why'}            the status badge: the one verdict of the list, the detail, the Findings
    _facets  {filter key: [values]}             optional: what the page's own selects filter on
    _detail  'summary' ([[label, value]]), 'tables' ([table()]), 'actions', 'findings'

and `_page` (page()): the kind, the columns and the words of the page. A value of a summary or a table cell is text,
or link() / badge() / chips() / lines() - the shared detail's pieces, named, never markup."""
from parsers.findings import finding, sort_findings

ROWS_MAX = 200          # the rows one detail table lists (its total says the rest)
RANK = {'bad': 0, 'warn': 1, 'info': 2, 'muted': 3, 'ok': 4}


def text(value):
    return value if isinstance(value, str) else ('' if value is None else str(value))


def page(tab, sub_tab, kind, plural, columns, namespaced=True, state='Status', only='Only with a problem', name='Name', name_w='flex', filters=()):
    """What the shared template needs to draw the page. columns: (key, label, width hint, priority[, 'num']) of the
    cells between Name and the status badge - the hints of diagTables.fit (narrow / text / num ...; priority 3
    hides first on a narrow pane). state: the header of the badge column; only: the label of the problems filter
    ('' on a page that judges nothing: no such filter);
    name / name_w: the header and the width hint of the first column when it is not an object's name.
    filters: more selects on the filter bar, each (key, label, [(value, text)]) - an object passes one when its
    `_facets[key]` (a list of values) holds the chosen value; the parser may fill a filter's options later
    (facet_options)."""
    return {'tab': tab, 'sub_tab': sub_tab, 'kind': kind, 'plural': plural, 'namespaced': bool(namespaced), 'state': state, 'only': only, 'name': name, 'name_w': name_w,
            'filters': [{'key': f[0], 'label': f[1], 'options': [{'value': v, 'text': t} for v, t in f[2]]} for f in filters],
            'columns': [{'key': c[0], 'label': c[1], 'w': c[2], 'p': c[3], 'num': len(c) > 4 and c[4] == 'num'} for c in columns]}


def facet_options(the_page, key, options):
    """A copy of the page with the options of one of its filters set ([(value, text)]): the values a parser only
    knows once it has read the gather (the checks that fired, the kinds that occur); a third item is an option's hover text."""
    out = dict(the_page)
    out['filters'] = [dict(f, options=[{'value': o[0], 'text': o[1], 'title': o[2] if len(o) > 2 else ''} for o in options]) if f['key'] == key else f for f in the_page['filters']]
    return out


def link(label, sub_tab, key=None, tab='workloads', query=None, title='', aria=''):
    """A cross-link: to the detail of `key` ("namespace/name", or the name of a cluster-scoped object) on another
    page, or to that page searched for `query`. aria: the link's accessible name where its text alone does not tell
    it from the next one ("Open logs: var/log/secure" for "Open logs"); it begins with the text."""
    out = {'text': text(label), 'tab': tab, 'sub_tab': sub_tab, 'query': ('detail=' + key) if key else text(query), 'title': title}
    if aria:
        out['aria'] = text(aria)
    return {'link': out}


def badge(kind, label):
    return {'badge': kind, 'text': text(label)}


def chips(mapping):
    """Labels (or a selector) as the shared chips."""
    return {'labels': {text(k): text(v) for k, v in (mapping or {}).items()}} if isinstance(mapping, dict) and mapping else ''


def lines(items):
    """Several values (texts, links) as the shared list; one value as itself; none as nothing."""
    items = [i for i in items if i not in ('', None)]
    return items[0] if len(items) == 1 else ({'list': items} if items else '')


def table(title, head, rows, empty='', is_open=True, total=None):
    """A section of the detail with the shared table. head: [(text, width hint)]; a row: its cells, or {'cells',
    'cls'} (ui-row-warn / ui-row-bad); empty: the sentence shown instead of an empty table."""
    rows = list(rows)
    return {'title': title, 'head': [{'text': h[0], 'w': h[1]} for h in head], 'rows': rows[:ROWS_MAX], 'total': total if total is not None else len(rows),
            'empty': empty, 'open': bool(is_open)}


def judge(obj, problems, ok='OK', ok_kind='ok', why=''):
    """The object's verdict from its problems ([(severity, the badge's text, why)], any order): `_state` is the worst
    one (else ok), each is a finding of the detail. Returns the state."""
    problems = sorted(problems, key=lambda p: RANK.get(p[0], 2))
    state = {'kind': problems[0][0], 'text': problems[0][1], 'why': problems[0][2]} if problems else {'kind': ok_kind, 'text': ok, 'why': why}
    obj['_state'] = state
    d = obj.setdefault('_detail', {})
    own = [finding(sev if sev in ('bad', 'warn') else 'info', label, reason) for sev, label, reason in problems]
    d['findings'] = sort_findings(own + (d.get('findings') or []))
    return state


def plural_s(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


def yes_no(value):
    return 'Yes' if value else 'No'
