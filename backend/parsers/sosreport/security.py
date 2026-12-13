"""The Security group page of a sosreport: its Findings are the sum of its pages' (worst first, each named after
the page it came from and linked to it), the checks' counts are the shared status cards, and what a sosreport cannot
show is said once, in the Findings - so a clean result is not read as a clean host."""
from parsers.findings import finding, sort_findings

from . import _seccheck as sc
from . import sec_checks, sec_tracked
from parsers._tracked import core as tracked_core


def _badge(c):
    """A page's badge from its counts: GOOD only when every check was judged and none is violated - with a check
    that could not be judged it is NO DATA (the line under the figure says how many), as on the must-gather's page."""
    if c['Critical'] or c['High']:
        return 'bad'
    if c['Medium']:
        return 'warn'
    if c['violation']:
        return 'info'
    return 'good' if c['pass'] and not c['missing'] else 'muted'


def parse(directory):
    out, checks, by_area = [], None, []
    try:
        results = sec_checks.evaluate(directory)
        checks = sc.counts(results)
        if sc.nothing_judged(results):
            out.append(sc.nothing_finding(results))
        for mod in sec_checks.AREA_MODULES:
            mine = [r for r in results if sc.CHECKS[r['id']]['area'] == mod.SUB]
            c = sc.counts(mine)
            by_area.append({'sub_tab': mod.SUB, 'label': sc.AREAS[mod.SUB], 'counts': c, 'badge': _badge(c)})
            for f in ([] if sc.nothing_judged(results) else sc.findings_of(mine, mod.SUB, limits=False)):
                f = dict(f)
                if not f.get('link'):
                    f['link'] = {'tab': sc.TAB, 'sub_tab': mod.SUB, 'query': ''}
                f['title'] = f"{sc.AREAS[mod.SUB]}: {f['title']}"
                out.append(f)
    except Exception as e:  # noqa: BLE001
        out.append(finding('warn', 'The security checks could not be evaluated', str(e)[:200]))
    tracked = None
    try:      # the Tracked Issues page: its counts for a card, its lines under the page's name
        results = sec_tracked.evaluate(directory)
        tracked = tracked_core.counts(results)
        out += tracked_core.group_findings(results)
    except Exception as e:  # noqa: BLE001
        out.append(finding('warn', 'The tracked issues could not be evaluated', str(e)[:200]))
    out.append(finding('info', *sc.LIMITS))
    return {'findings': out if checks and checks['missing'] == checks['total'] else sort_findings(out), 'checks': checks, 'areas': by_area, 'tracked': tracked}
