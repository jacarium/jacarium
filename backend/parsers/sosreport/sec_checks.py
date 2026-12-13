"""Security > Security Checks of a sosreport: every check once, with the page that shows it. The checks live with
their pages (sec_logins, sec_ssh, sec_persistence, sec_jobs, sec_selinux, sec_firewall, sec_tls, sec_web); this page evaluates them all
- the log scans are shared (parsers/sosreport/_seccheck.py scan_once), so no log is read twice."""
from . import _seccheck as sc
from . import sec_firewall, sec_jobs, sec_logins, sec_persistence, sec_selinux, sec_ssh, sec_tls, sec_web

SUB = 'sec_checks'
PAGE = sc.checks_page(SUB, 'security checks', area_column=True)
AREA_MODULES = (sec_logins, sec_ssh, sec_persistence, sec_jobs, sec_selinux, sec_firewall, sec_tls, sec_web)


def evaluate(directory):
    """Every check's result; an area that cannot be read at all leaves its checks unjudged, never passed."""
    out = []
    for mod in AREA_MODULES:
        try:
            out += mod.evaluate(directory)
        except Exception as e:  # noqa: BLE001 - one area's error never hides the others
            out += [sc.missing(cid, f"{sc.AREAS[mod.SUB]} could not be read", [], str(e)[:200]) for cid, c in sc.CHECKS.items() if c['area'] == mod.SUB]
    return out


def actions():
    """A check's quick actions on this page: its own page first, then the ones its page offers."""
    out = {}
    for mod in AREA_MODULES:
        out.update(getattr(mod, 'ACTIONS', {}))
    for cid, c in sc.CHECKS.items():
        out[cid] = [{'label': 'Open ' + sc.AREAS[c['area']], 'tab': sc.TAB, 'sub_tab': c['area'], 'query': cid, 'title': f"Security > {sc.AREAS[c['area']]}, searched for {cid}"}] + out.get(cid, [])
    return out


def parse(directory):
    results, acts = evaluate(directory), actions()
    # a page whose rows are not checks (Scheduled Jobs lists jobs): searched for a check's id it shows the jobs that
    # check found - so for a check that found none it is opened as it is
    plain = {cid for mod in AREA_MODULES if getattr(mod, 'ROWS_ARE_JOBS', False) for cid, c in sc.CHECKS.items() if c['area'] == mod.SUB}
    for res in results:
        if res['id'] in plain and res['verdict'] != 'violation':
            area = sc.AREAS[sc.CHECKS[res['id']]['area']]
            acts[res['id']] = [dict(acts[res['id']][0], query='', title=f"Security > {area}")] + acts[res['id']][1:]
    return sc.page_result(results, PAGE, directory, acts)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
