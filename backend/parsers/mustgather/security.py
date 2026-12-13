"""Overview for the "Security & Certificates" tab of a must-gather.

Clicking the parent header loads this summary. Its Findings are the sum of its sub-tabs' (worst first, each
linked to the tab it came from), like the Compute and Storage group pages: the security checks' pages
(parsers/mustgather/_seccheck.py), the tracked issues (parsers/mustgather/sec_tracked.py), the TLS secrets and the CSRs. Below them: the checks' counts as the shared
status cards, what a must-gather cannot show (so a clean result is not read as a secure cluster), the certificate
counts and the pending CSRs, and the StackRox policies a must-gather cannot answer.
"""
from parsers.findings import finding, sort_findings
from parsers.mustgather import _seccheck as sc
from parsers.mustgather import sec_checks, sec_tracked, sec_workloads
from parsers._tracked import core as tracked_core
from parsers.mustgather import csr as csr_parser
from parsers.mustgather import tls_secrets as tls_parser

TLS_STATUSES = ("Expired", "Expiring Soon", "Valid")
CSR_STATUSES = ("Pending", "Approved", "Denied", "Failed")


def _summarise_tls(secrets):
    counts = {status: 0 for status in TLS_STATUSES}
    attention = []
    errors = []
    for secret in secrets:
        if "error" in secret and "status" not in secret:
            errors.append({"file": secret.get("file", ""), "error": secret["error"]})
            continue
        status = secret.get("status", "")
        counts[status] = counts.get(status, 0) + 1
        if status in ("Expired", "Expiring Soon"):
            attention.append({
                "namespace": secret.get("namespace", ""),
                "name": secret.get("name", ""),
                "status": status,
                "days_left": secret.get("days_left", 0),
                "days_display": secret.get("days_display", ""),
                "expiry": secret.get("expiry", ""),
            })
    attention.sort(key=lambda s: s["days_left"])
    return {
        "total": sum(counts.values()),
        "counts": counts,
        "attention": attention,
        "errors": errors,
    }


def _summarise_csr(requests):
    counts = {status: 0 for status in CSR_STATUSES}
    pending = []
    errors = []
    for req in requests:
        if "error" in req and "status" not in req:
            errors.append({"file": req.get("file", ""), "error": req["error"]})
            continue
        status = req.get("status", "")
        counts[status] = counts.get(status, 0) + 1
        if status == "Pending":
            pending.append({
                "name": req.get("name", ""),
                "username": req.get("username", ""),
                "signer_name": req.get("signer_name", ""),
            })
    pending.sort(key=lambda r: r["name"])
    return {
        "total": sum(counts.values()),
        "counts": counts,
        "pending": pending,
        "errors": errors,
    }


SECURITY_SUBS = ('sec_workloads', 'sec_network', 'sec_auth', 'sec_apiserver', 'sec_images', 'sec_admission', 'sec_secrets', 'sec_rbac', 'sec_nodes')


def _checks(directory):
    """The security checks of the group page: the counts for the status cards and the sub-tabs' Findings, each
    under its page's name; what a must-gather cannot show is said once, not once per page."""
    out = []
    try:
        results = sec_checks.evaluate(directory)
    except Exception as e:  # noqa: BLE001 - a readable reason, never the raw exception
        from parsers.mustgather._common import reason_of
        return None, [finding('warn', 'The security checks could not be read', reason_of(e))]
    gone = sc.missing_inputs(results)
    brief = len(gone) > sc.MISSING_LINES      # a gather that holds next to nothing: one line, not one per place and page
    by_area = {}
    for res in results:
        by_area.setdefault(sc.CHECKS[res['id']]['area'], []).append(res)
    for area, items in by_area.items():
        sub = area if area.startswith('sec_') else sec_checks.SUB
        for f in sc.findings_of(items, sub, limits=False, missing='none' if brief else 'each'):
            f = dict(f)
            f['title'] = f"{sc.AREAS[area]}: {f['title']}"
            out.append(f)
    if brief:
        out.append(sc.missing_brief(gone))
    note = sec_checks.acs_note(directory)
    if note:
        out.append(note)
    summary = sec_checks.summary(results)
    summary['catalogue'] = len(sc.CHECKS)
    summary['images'] = len(sec_checks.images(directory))
    summary['namespaces'] = sec_workloads.inventory(directory)['namespaces']
    return summary, out


def _tracked(directory):
    """The Tracked Issues page's counts and its lines for this page (under the page's name, linked to it); an issue
    the gather cannot tell is a line, never a pass."""
    try:
        results = sec_tracked.evaluate(directory)
    except Exception as e:  # noqa: BLE001 - a readable reason, never the raw exception
        from parsers.mustgather._common import reason_of
        return None, [finding('warn', 'The tracked issues could not be read', reason_of(e))]
    return tracked_core.counts(results), tracked_core.group_findings(results)


def parse(directory):
    tls = _summarise_tls(tls_parser.parse(directory) or [])
    csrs = _summarise_csr(csr_parser.parse(directory) or [])
    checks, findings = _checks(directory)
    tracked, tracked_lines = _tracked(directory)
    findings += tracked_lines
    findings.append(finding('info', *sc.LIMITS))
    for mod in (tls_parser, csr_parser):
        for f in (mod.findings(directory) if hasattr(mod, 'findings') else []):
            f = dict(f)
            f['title'] = ('TLS: ' if mod is tls_parser else 'CSR: ') + f['title']
            if f.get('severity') in ('bad', 'warn') and not f.get('link'):
                f['link'] = {'tab': 'security', 'sub_tab': 'tls_secrets' if mod is tls_parser else 'csr', 'query': ''}
            findings.append(f)
    return {
        "findings": sort_findings(findings),
        "tls": tls,
        "csr": csrs,
        "checks": checks,
        "tracked": tracked,
        "limits": sc.LIMITS[0] + '. ' + sc.LIMITS[1][0].upper() + sc.LIMITS[1][1:] + '.',
        "not_possible": sc.NOT_POSSIBLE,
        "stackrox": {"version": sc.STACKROX_VERSION, "total": len(sc.stackrox_policies()), "answered": len(sc.stackrox_policies()) - len(sc.NOT_POSSIBLE)},
        "needs_attention": (
            tls["counts"]["Expired"] + tls["counts"]["Expiring Soon"] + csrs["counts"]["Pending"]
        ),
    }
