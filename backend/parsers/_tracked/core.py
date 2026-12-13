"""Security > Tracked Issues: a short, selected list of public issues (CVEs, bugs, bulletins), each checked against
the report - the page of a must-gather (parsers/mustgather/sec_tracked.py) and of a sosreport
(parsers/sosreport/sec_tracked.py). The entries are data (catalogue.py, with the rules they follow); this module is
the one way an entry and its verdict become a row of the shared kinds page (templates/tabs/_kinds.html), a detail
and a line of the Findings strip. It reads no report.

An entry has four verdicts:

    affected       the report shows the conditions of the issue and no mitigation
    mitigated      the conditions are there and a mitigation the entry names was seen
    not_affected   the report shows that a condition does not hold (the product is absent, the fixed build is installed)
    cant_tell      what the rule reads is not in the report - never a pass: the detail says what to run instead

A rule (a function of the page's module, named by the entry's detect.rule) returns one of affected(), mitigated(),
not_affected(), cant_tell(). A rule that raises is "can't tell", never a pass and never a raw error on the page."""
from parsers import _kinds
from parsers.findings import finding, sort_findings

from .catalogue import ENTRIES

TAB = 'security'
SUB = 'sec_tracked'
LABEL = 'Tracked Issues'
AFFECTED, MITIGATED, NOT_AFFECTED, CANT_TELL = 'affected', 'mitigated', 'not_affected', 'cant_tell'
TEXT = {AFFECTED: 'Affected', MITIGATED: 'Mitigated', NOT_AFFECTED: 'Not affected', CANT_TELL: "Can't tell"}
SEVERITIES = ('Critical', 'Important', 'Moderate', 'Low')
BADGE = {'Critical': 'bad', 'Important': 'bad', 'Moderate': 'warn', 'Low': 'info'}
SEEN, NOT_SEEN, NOT_COLLECTED = 'Seen', 'Not seen', 'Not collected'
MITIGATION_BADGE = {SEEN: 'ok', NOT_SEEN: 'warn', NOT_COLLECTED: 'muted'}
NOT_A_SCAN = ('A selected list, not a vulnerability scan', 'An issue that is not listed here was not checked.')


def entries_for(report_type):
    return [e for e in ENTRIES if report_type in e['reports']]


def page(report_word):
    """The page's description: the shared kinds page (no subtitle: the Findings strip leads, then the list)."""
    out = _kinds.page(TAB, SUB, 'Tracked issue', 'tracked issues', [('issue', 'Issue', 'text', 1), ('product', 'Affects', 'text', 3), ('severity', 'Severity', 'narrow', 2)],
                      namespaced=False, state='Result', only='Only affected', name='ID', name_w='narrow',
                      filters=(('severity', 'Severity', [(s, s) for s in SEVERITIES]), ('result', 'Result', [(TEXT[v], TEXT[v]) for v in (AFFECTED, MITIGATED, NOT_AFFECTED, CANT_TELL)])))
    out['report'] = report_word
    return out


# ---------------------------------------------------------------- a rule's result

def evidence(what, found, where='', link=None):
    """One thing the rule read: what it is, what was found, the file it was read from; link: _kinds.link()."""
    return {'what': _kinds.text(what), 'found': _kinds.text(found), 'where': _kinds.text(where), 'link': link}


def mitigation(entry, key, state, note='', where=''):
    """One mitigation signal of the entry (by its key) and whether the report shows it: SEEN, NOT_SEEN, NOT_COLLECTED."""
    text = next((m['text'] for m in entry.get('mitigations') or [] if m['key'] == key), key)
    return {'key': key, 'text': text, 'state': state, 'note': _kinds.text(note), 'where': _kinds.text(where)}


def _result(verdict, why, rows=(), mitigations=(), hint=''):
    return {'verdict': verdict, 'why': _kinds.text(why), 'evidence': list(rows), 'mitigations': list(mitigations), 'hint': _kinds.text(hint)}


def affected(why, rows=(), mitigations=(), hint=''):
    return _result(AFFECTED, why, rows, mitigations, hint)


def mitigated(why, rows=(), mitigations=()):
    return _result(MITIGATED, why, rows, mitigations)


def not_affected(why, rows=(), mitigations=()):
    return _result(NOT_AFFECTED, why, rows, mitigations)


def cant_tell(entry, why, rows=(), mitigations=(), key=None):
    """What the rule reads is not in the report. The hint is the entry's own: hints[key], else its general hint."""
    return _result(CANT_TELL, why, rows, mitigations, (entry.get('hints') or {}).get(key) or entry.get('hint') or '')


def hint_of(entry, key):
    return (entry.get('hints') or {}).get(key) or entry.get('hint') or ''


def evaluate(report_type, rules, subject):
    """[(entry, result)] of every entry of the report type, in the catalogue's order. rules: {rule name: function
    (entry, subject)}. An entry whose rule is missing or raises is "can't tell"."""
    out = []
    for entry in entries_for(report_type):
        rule = rules.get((entry.get('detect') or {}).get('rule'))
        try:
            res = rule(entry, subject) if rule else cant_tell(entry, 'This report type has no rule for the entry.')
        except Exception:  # noqa: BLE001 - never the raw exception on a page, and never a pass
            res = cant_tell(entry, 'The report could not be read for this issue.')
        out.append((entry, res))
    return out


# ---------------------------------------------------------------- the page's pieces

def state_of(entry, res):
    """(badge kind, text, why): the one verdict of the row, the detail and the Findings."""
    v = res['verdict']
    kind = {AFFECTED: BADGE.get(entry['severity'], 'warn'), MITIGATED: 'info', NOT_AFFECTED: 'ok', CANT_TELL: 'muted'}[v]
    return kind, TEXT[v], res['why']


def severity_text(entry):
    """'Important (Red Hat), CVSS 9.9'."""
    return entry['severity'] + (f" ({entry['rated_by']})" if entry.get('rated_by') else '') + (f", CVSS {entry['cvss']}" if entry.get('cvss') else '')


SIGN_NOTE = 'A match is a possible sign, not proof. No match is not a clean result.'


def sign(entry, where, note=''):
    """The entry's sign of exploitation for the detail: what to look for, where (a cross-link of the page, or a
    badge that says the evidence is not in the report) and the note. None for an entry without one."""
    return {'text': entry['signs'], 'where': where, 'note': note or SIGN_NOTE, 'source': entry.get('signs_source') or ''} if entry.get('signs') else None


def as_object(entry, res, actions=None, signs=None):
    """The entry and its verdict as an object of the shared kinds page: `_row`, `_state`, `_facets`, `_detail`. The
    JSON of the detail is this object: the catalogue's words and what the rule read."""
    kind, label, why = state_of(entry, res)
    obj = {'kind': 'TrackedIssue', 'metadata': {'name': entry['id']},
           'spec': {'issue': entry['title'], 'aliases': entry.get('aliases') or [], 'affects': entry['product'], 'severity': entry['severity'], 'ratedBy': entry.get('rated_by') or '', 'cvss': entry.get('cvss') or '',
                    'summary': entry['summary'], 'remediation': entry['fix'], 'mitigation': entry.get('mitigation') or '', 'mitigationSource': entry.get('mitigation_source') or '', 'sources': entry['sources']},
           'status': {'result': label, 'why': why, 'checked': [{'what': r['what'], 'found': r['found'], 'readFrom': r['where']} for r in res['evidence']],
                      'mitigations': [{'mitigation': m['text'], 'state': m['state'], 'note': m['note']} for m in res['mitigations']], 'whatToRun': res['hint']}}
    # the shared detail's sections an issue does not have (a pod template, conditions, events, field ownership) stay empty
    obj['_detail'] = {'kind': 'TrackedIssue', 'findings': [], 'containers': [], 'volumes': [], 'conditions': [], 'events': [], 'ownership': None, 'age': '', 'owner': None, 'labels': {}, 'annotations': 0}
    obj['_age_seconds'] = 0
    obj['_title'] = f"{entry['id']} · {entry['title']}"
    _kinds.judge(obj, [(kind, label, why)] if res['verdict'] == AFFECTED else [], ok=label, ok_kind=kind, why=why)
    d = obj['_detail']
    if res['verdict'] == CANT_TELL:
        d['findings'] = [finding('info', "Can't tell from this report", ' '.join(x for x in (why, res['hint']) if x))]
    obj['_row'] = {'issue': entry['title'], 'product': entry['product'], 'severity': entry['severity']}
    obj['_sort'] = {'severity': SEVERITIES.index(entry['severity']) if entry['severity'] in SEVERITIES else len(SEVERITIES)}
    obj['_facets'] = {'severity': [entry['severity']], 'result': [label]}
    d['summary'] = [['Issue', entry['title']], ['Result', _kinds.badge(kind, label)], ['Why', why], ['What to run', res['hint']], ['Severity', severity_text(entry)], ['Affects', entry['product']],
                    ['Also known as', ', '.join(entry.get('aliases') or [])], ['About', entry['summary']], ['Remediation', entry['fix']], ['Mitigation', entry.get('mitigation') or ''], ['Mitigation source', entry.get('mitigation_source') or ''],
                    ['Sources', _kinds.lines(entry['sources'])]]
    d['tables'] = []
    if res['evidence']:
        d['tables'].append(_kinds.table('Checked', [('What', 'text'), ('Found', 'wrap'), ('Read from', 'text')], [[r['what'], r['link'] or r['found'], r['where']] for r in res['evidence']]))
    if res['mitigations']:
        d['tables'].append(_kinds.table('Mitigations', [('Mitigation', 'wrap'), ('State', 'narrow'), ('Note', 'wrap'), ('Read from', 'text')],
                                        [[m['text'], _kinds.badge(MITIGATION_BADGE[m['state']], m['state']), m['note'], m['where']] for m in res['mitigations']]))
    # what to look for, with the link that opens the evidence: only where the issue can apply
    if signs and res['verdict'] != NOT_AFFECTED:
        where = signs['where']
        obj['status']['signs'] = {'lookFor': signs['text'], 'where': (where.get('link') or {}).get('title') or where.get('text') or '', 'note': signs['note'], 'source': signs['source']}
        d['tables'].append(_kinds.table('Signs to look for', [('Look for', 'wrap'), ('Where', 'text'), ('Note', 'wrap'), ('Source', 'text')], [[signs['text'], where, signs['note'], signs['source']]]))
    d['actions'] = list(actions or [])
    return obj


def counts(results):
    """The numbers of the group page: {'total', 'affected', 'mitigated', 'not_affected', 'cant_tell', 'badge'}."""
    out = {'total': len(results), AFFECTED: 0, MITIGATED: 0, NOT_AFFECTED: 0, CANT_TELL: 0}
    worst = None
    for entry, res in results:
        out[res['verdict']] += 1
        if res['verdict'] == AFFECTED:
            kind = BADGE.get(entry['severity'], 'warn')
            worst = kind if worst is None or _kinds.RANK[kind] < _kinds.RANK[worst] else worst
    # GOOD only when every issue was judged and none is affected or merely mitigated; with one that could not be
    # told it is NO DATA
    out['badge'] = worst or ('muted' if out[CANT_TELL] or not results else ('info' if out[MITIGATED] else 'good'))
    return out


def findings_of(results, scope=True, link=True):
    """The Findings of the page: a line per affected issue (its severity, linked to the page searched for it), an
    INFO per mitigated one and per one the report cannot tell (with what to run), a GOOD only when issues were
    judged and none is affected, and that the list is a selection (scope)."""
    out = []
    clear = 0
    for entry, res in results:
        v = res['verdict']
        where = {'tab': TAB if link else None, 'sub_tab': SUB, 'query': entry['id']}
        if v == AFFECTED:
            out.append(finding(BADGE.get(entry['severity'], 'warn'), f"{entry['id']}: affected", f"{entry['severity']}. {res['why']}", count=1, hint=f"{entry['id']} · {entry['title']}", **where))
        elif v == MITIGATED:
            out.append(finding('info', f"{entry['id']}: mitigated", res['why'], hint=f"{entry['id']} · {entry['title']}", **where))
        elif v == CANT_TELL:
            out.append(finding('info', f"{entry['id']}: can't tell", ' '.join(x for x in (res['why'], res['hint']) if x), hint=f"{entry['id']} · {entry['title']}", **where))
        else:
            clear += 1
    if clear and not any(f['severity'] in ('bad', 'warn') for f in out):
        untold = sum(1 for _e, r in results if r['verdict'] == CANT_TELL)
        out.append(finding('good', f"{_kinds.plural_s(clear, 'tracked issue')}: not affected" + (f", {untold} can't tell" if untold else '')))
    if not results:
        out.append(finding('info', 'No tracked issue for this report type'))
    if scope:
        out.append(finding('info', *NOT_A_SCAN))
    return sort_findings(out)


def group_findings(results):
    """The page's lines for the Security group page: each under the page's name and linked to it; a GOOD line and
    the scope note stay on the page itself. A report that can tell none of several issues says so once."""
    out = []
    if len(results) > 1 and all(res['verdict'] == CANT_TELL for _entry, res in results):      # nothing to judge on: said once, the page lists each
        whys = {res['why'] for _entry, res in results}
        return [finding('info', f"{LABEL}: {len(results)} issues can't be told from this report", whys.pop() if len(whys) == 1 else 'The page says what to run for each.', tab=TAB, sub_tab=SUB)]
    for f in findings_of(results, scope=False):
        if f['severity'] == 'good':
            continue
        f = dict(f)
        f['title'] = f"{LABEL}: {f['title']}"
        out.append(f)
    return out


def objects(results, actions=None, signs=None):
    """{'': {id: object}} of the shared kinds page ({} without an entry: the Findings alone); actions: {entry id:
    [action]}; signs: a function (entry) -> sign() of the report type."""
    return {'': {entry['id']: as_object(entry, res, (actions or {}).get(entry['id']), signs(entry) if signs else None) for entry, res in results}} if results else {}
