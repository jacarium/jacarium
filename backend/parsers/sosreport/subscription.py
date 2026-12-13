"""System > Subscription & Repos of a sosreport: is the host registered, is it pinned to a minor release, which
repositories does it install from.

Read from (the sos subscription_manager, dnf / yum and insights plugins' files, each optional):

    registration     sos_commands/subscription_manager/subscription-manager_identity
    status           sos_commands/subscription_manager/subscription-manager_status (sos 4.5.2 and newer)
    release          sos_commands/subscription_manager/subscription-manager_release_--show, else etc/dnf/vars/releasever
    enabled repos    sos_commands/dnf/dnf_-C_repolist (sos 4.4 and newer), else sos_commands/yum/yum_-C_repolist
    repo files       etc/yum.repos.d/*.repo (redhat.repo and the others), a section each; sos masks their passwords
    Insights         etc/insights-client/.registered (sos 4.1 and newer), sos_commands/insights/insights-client_--status
                     (sos 4.10.2 and newer). No sos copies .unregistered: with the plugin's other files in the report
                     and no .registered, the host is not registered.

A URL's user and password are never shown. A finding states what the report says: not registered, a status that is
not Current, no enabled repository, a pinned release. What the report does not hold is said as not collected."""
import re

from parsers.findings import finding, no_data, sort_findings

from . import _hostfacts as hf
from . import _seccheck as sc

TAB, SUB = 'system', 'subscription'
SM = 'sos_commands/subscription_manager/'
IDENTITY = SM + 'subscription-manager_identity'
STATUS = SM + 'subscription-manager_status'
RELEASE = SM + 'subscription-manager_release_--show'
RELEASEVER = ('etc/dnf/vars/releasever', 'etc/yum/vars/releasever')
REPOLIST = ('sos_commands/dnf/dnf_-C_repolist', 'sos_commands/yum/yum_-C_repolist')
REPO_FILES = 'etc/yum.repos.d/*.repo'
INSIGHTS_ON = 'etc/insights-client/.registered'
INSIGHTS_STATUS = 'sos_commands/insights/insights-client_--status'
INSIGHTS_CONF = 'etc/insights-client/insights-client.conf'
REPOS_MAX = 2000
# the repositories of an extended life cycle, by the id Red Hat gives them
RE_EXTENDED = re.compile(r'-(eus|e4s|aus|tus)-')
RE_URL_SECRET = re.compile(r'(\w+://)[^/@\s]+@')


def registration(report):
    """{'collected', 'registered' (True / False / None), 'uuid', 'name', 'org'} from subscription-manager identity."""
    text = report.text(IDENTITY, 8192)
    field = lambda name: (re.search(r'^' + name + r':\s*(.+)$', text, re.M | re.I) or [None, ''])[1].strip()   # noqa: E731
    uuid = field('system identity')
    registered = True if uuid else (False if re.search(r'not (yet )?registered', text, re.I) else None)
    return {'collected': report.has(IDENTITY), 'registered': registered, 'uuid': sc.text(uuid, 80), 'name': sc.text(field('name'), 200), 'org': sc.text(field('org name') or field('org ID'), 200)}


def status(report):
    """{'collected', 'overall' ('Current', 'Invalid', ...), 'sca' (Simple Content Access), 'text'} from subscription-manager status."""
    text = report.text(STATUS, 16000)
    m = re.search(r'^Overall Status:\s*(.+)$', text, re.M)
    return {'collected': report.has(STATUS), 'overall': sc.text(m.group(1).strip(), 60) if m else '', 'sca': 'Simple Content Access' in text, 'text': sc.text(text.strip(), 8000)}


def release(report):
    """{'collected', 'pinned' (the release, '' when not set), 'source'}."""
    text = report.text(RELEASE, 2000)
    m = re.search(r'^Release:\s*(\S+)', text, re.M)
    if m:
        return {'collected': True, 'pinned': sc.text(m.group(1), 40), 'source': RELEASE}
    rel = report.first(*RELEASEVER)
    if rel and report.text(rel, 200).strip():
        return {'collected': True, 'pinned': sc.text(report.text(rel, 200).strip(), 40), 'source': rel}
    return {'collected': report.has(RELEASE), 'pinned': '', 'source': RELEASE if report.has(RELEASE) else ''}


def repolist(report):
    """The enabled repositories as dnf / yum list them: ({id: name}, the file read or '')."""
    rel = report.first(*REPOLIST)
    out, started = {}, False
    for line in report.lines(rel) if rel else ():
        parts = line.split(None, 1)
        if not started:
            started = line.lower().startswith('repo id')
            continue
        if not parts or parts[0].lower().startswith(('repolist:', 'total')):
            continue
        rid = parts[0].lstrip('!*').split('/')[0]
        out[rid] = sc.text(re.sub(r'\s+[\d,]+(?:\+\d+)?$', '', parts[1]).strip() if len(parts) > 1 else '', 200)
    return out, rel or ''


def repo_files(report):
    """Every section of etc/yum.repos.d/*.repo: [{'id', 'name', 'enabled' (the file's own setting), 'url', 'file'}]."""
    out = []
    for rel in report.glob(REPO_FILES):
        current = None
        for line in report.lines(rel):
            line = line.strip()
            m = re.match(r'^\[([^\]]+)\]$', line)
            if m:
                current = {'id': sc.text(m.group(1), 200), 'name': '', 'enabled': True, 'url': '', 'file': rel}
                if len(out) < REPOS_MAX:
                    out.append(current)
                continue
            key, sep, value = line.partition('=')
            key, value = key.strip().lower(), value.strip()
            if current is None or not sep or line.startswith('#'):
                continue
            if key == 'name':
                current['name'] = sc.text(value, 200)
            elif key == 'enabled':
                current['enabled'] = value.lower() not in ('0', 'false', 'no')
            elif key in ('baseurl', 'metalink', 'mirrorlist') and not current['url']:
                current['url'] = sc.text(RE_URL_SECRET.sub(r'\1', value), 300)
    return out


def repos(report):
    """One row per repository: the sections of the repo files, enabled as dnf says where its list was collected (else
    as the file says), then what dnf lists and no file holds. ([rows], the repolist read or '', whether any source was there)."""
    listed, rel = repolist(report)
    rows = repo_files(report)
    for r in rows:
        r['enabled'] = (r['id'] in listed) if rel else r['enabled']
        r['name'] = r['name'] or listed.get(r['id'], '')
    seen = {r['id'] for r in rows}
    rows += [{'id': rid, 'name': name, 'enabled': True, 'url': '', 'file': rel} for rid, name in listed.items() if rid not in seen]
    for r in rows:
        r['extended'] = bool(RE_EXTENDED.search(r['id']))
    rows.sort(key=lambda r: (not r['enabled'], r['id']))
    return rows, rel, bool(rel or report.glob(REPO_FILES))


def insights(report):
    """{'collected', 'registered' (True / False / None), 'source'} of insights-client."""
    text = report.text(INSIGHTS_STATUS, 2000)
    if report.has(INSIGHTS_ON):
        return {'collected': True, 'registered': True, 'source': INSIGHTS_ON}
    if text.strip():
        return {'collected': True, 'registered': False if re.search(r'not registered|unregistered', text, re.I) else (True if re.search(r'registered', text, re.I) else None), 'source': INSIGHTS_STATUS}
    if report.has(INSIGHTS_CONF) and hf.sos_version(report) >= (4, 1):
        return {'collected': True, 'registered': False, 'source': INSIGHTS_ON}      # the plugin ran and found no .registered to copy
    return {'collected': report.has(INSIGHTS_CONF), 'registered': None, 'source': INSIGHTS_CONF if report.has(INSIGHTS_CONF) else ''}


def findings_for(data, sos=()):
    reg, st, rel, ins = data['registration'], data['status'], data['release'], data['insights']
    enabled = [r for r in data['repos'] if r['enabled']]
    if not reg['collected'] and not st['collected'] and not data['repos_collected'] and not ins['collected']:
        return [no_data('No subscription or repository data in this sosreport', [IDENTITY, REPOLIST[0], 'etc/yum.repos.d'], 'sos ran without the subscription_manager and dnf plugins')]
    out = []
    if reg['registered'] is False:
        out.append(finding('warn', 'The system is not registered', 'It gets no packages from the Red Hat repositories.'))
    elif reg['registered'] is None:
        out.append(no_data('Registration not collected', [IDENTITY]))
    if st['overall'] and st['overall'] not in ('Current', 'Disabled') and reg['registered'] is not False:
        out.append(finding('warn', f"Subscription status is {st['overall']}", 'As subscription-manager status reported it.'))
    if not st['collected'] and reg['registered']:
        out.append(no_data('Subscription status not collected', [STATUS], 'sos before 4.5.2 does not run it' if () < sos < (4, 5, 2) else None))
    if data['repos_collected'] and not enabled:
        out.append(finding('warn', 'No repository is enabled', 'dnf can install or update nothing.'))
    elif not data['repos_collected']:
        out.append(no_data('Repositories not collected', [REPOLIST[0], 'etc/yum.repos.d']))
    if rel['pinned']:
        extended = [r['id'] for r in enabled if r['extended']]
        out.append(finding('info', f"The release is pinned to {rel['pinned']}", 'dnf stays on this minor release. ' + (f"{len(extended)} extended-support repositor{'ies are' if len(extended) != 1 else 'y is'} enabled." if extended else 'No extended-support repository is enabled.')))
    if ins['registered'] is False:
        out.append(finding('info', 'Not registered with Red Hat Insights', f"The report has no {INSIGHTS_ON}." if ins['source'] == INSIGHTS_ON else f"Read from {ins['source']}."))
    elif ins['collected'] and ins['registered'] is None:
        out.append(no_data('Insights registration not collected', [INSIGHTS_ON, INSIGHTS_STATUS]))
    if not any(f['severity'] in ('bad', 'warn') for f in out) and reg['registered'] and enabled:
        out.append(finding('good', f"Registered, {len(enabled)} repositor{'ies' if len(enabled) != 1 else 'y'} enabled"))
    return sort_findings(out)


def parse(directory):
    report = sc.Report(directory)
    rows, listed, collected = repos(report)
    data = {'registration': registration(report), 'status': status(report), 'release': release(report), 'repos': rows, 'repolist_file': listed, 'repos_collected': collected, 'insights': insights(report)}
    data['enabled'] = sum(1 for r in rows if r['enabled'])
    data['findings'] = findings_for(data, hf.sos_version(report))
    return data
