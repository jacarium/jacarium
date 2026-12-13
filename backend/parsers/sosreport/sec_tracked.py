"""Security > Tracked Issues of a sosreport: the selected public issues of the catalogue
(parsers/_tracked/catalogue.py) that a sosreport can answer, each with a verdict - Affected, Mitigated, Not
affected, Can't tell (parsers/_tracked/core.py; "can't tell" is never a pass).

The rule 'rpm_fixed': the installed build of a package against the fixed build a public erratum states, per RHEL
major release. An entry needs no code: it names the packages and `epoch:version-release`.

    installed-rpms                        the installed builds (sos: rpm -qa, name-version-release.arch - no epoch)
    sos_commands/dnf/dnf_list_installed   the epoch, where dnf wrote one (`1:3.5.10-1.el9_9`); optional
    etc/redhat-release, etc/os-release    whether the host is Red Hat Enterprise Linux, and its major release

The comparison is rpm's own order, the epoch first (parsers/_tracked/rpmver.py). sos records no epoch in
installed-rpms: when dnf's list is not in the report either, the installed build is taken to have the fixed build's
epoch (a package keeps its epoch within a RHEL major release), and the detail says so.

    Not affected   none of the packages is installed, or every installed one is the fixed build or later
    Affected       an installed build is older than the fixed one
    Can't tell     no package list; not Red Hat Enterprise Linux (the erratum is Red Hat's); a major release the
                   entry states no fixed build for

An older build of another minor release (el9_4 against a fix in el9_9) is Affected, as a scanner reads Red Hat's
data: the detail notes that an extended-support stream can carry its own fixed build."""
import re

from parsers._tracked import core, rpmver
from parsers.findings import finding, recall, remember

from . import _hostfacts as hf
from . import _seccheck as sc
from ._common import report_root
from .sec_ssh import el_major

SUB = core.SUB
PAGE = core.page('sosreport')
REPORT = 'sosreport'
DNF_LIST = 'sos_commands/dnf/dnf_list_installed'
RELEASE_FILES = ('etc/redhat-release', 'etc/os-release')
RHEL = re.compile(r'Red Hat Enterprise Linux|^ID="?rhel"?\s*$', re.M)
DIST = re.compile(r'\.(el\d+(?:_\d+)?)')
ACTIONS_PACKAGES = [{'label': 'Open Package Changes', 'tab': 'system', 'sub_tab': 'packages', 'query': '', 'title': 'System > Package Changes'}]


def release_of(report):
    """(is it Red Hat Enterprise Linux, its major release or None, the file that says so or '')."""
    for rel in RELEASE_FILES:
        text = report.text(rel, 4096)
        if text.strip():
            return bool(RHEL.search(text)), el_major(report), rel
    return False, None, ''


def dnf_epochs(report, names):
    """{(name, version-release): epoch} of dnf's list of installed packages, for these names; {} when not collected."""
    out = {}
    for line in report.lines(DNF_LIST):
        parts = line.split()
        if len(parts) < 2 or '.' not in parts[0]:
            continue
        name = parts[0].rsplit('.', 1)[0]
        if name in names:
            epoch, version, release = rpmver.split_evr(parts[1])
            out[(name, f'{version}-{release}')] = epoch or 0
    return out


def installed(report, names):
    """[{'name', 'vr' (version-release), 'arch', 'epoch' (None when the report records none)}] of these packages."""
    epochs = dnf_epochs(report, names)
    out = []
    for pkg in hf.installed_rpms(report):
        if pkg['name'] in names:
            vr, arch = rpmver.strip_arch(pkg['version'])
            out.append({'name': pkg['name'], 'vr': vr, 'arch': arch, 'epoch': epochs.get((pkg['name'], vr))})
    return out


def rpm_fixed(entry, report):
    if not report.has(hf.INSTALLED_RPMS):
        return core.cant_tell(entry, 'No package list in this sosreport.', [core.evidence('Installed packages', 'none', hf.INSTALLED_RPMS)])
    rhel, major, where = release_of(report)
    release = core.evidence('Release', (report.text(where, 400).splitlines() or [''])[0][:120] if where == RELEASE_FILES[0] else (f'major release {major}' if major else 'not known'), where or RELEASE_FILES[0])
    if not rhel:
        return core.cant_tell(entry, 'Not Red Hat Enterprise Linux: the fixed build is Red Hat\'s.' if where else 'The report does not name the release.', [release])
    fixed = next((f for f in entry['detect']['fixed'] if f['rhel'] == major), None)
    if not fixed:
        return core.cant_tell(entry, f"No fixed build is recorded here for RHEL {major}." if major else 'The report does not name the major release.', [release])
    fe, fv, fr = rpmver.split_evr(fixed['evr'])
    fe = fe or 0
    fixed_text = rpmver.show(fe, fv, fr)
    pkgs = installed(report, set(fixed['packages']))
    rows = [release, core.evidence('Fixed build', f"{', '.join(fixed['packages'])} {fixed_text}", 'the entry\'s sources')]
    if not pkgs:
        return core.not_affected(f"{fixed['packages'][0]} is not installed.", rows)
    old, assumed = [], False
    for p in pkgs:
        epoch = p['epoch']
        if epoch is None:           # sos wrote no epoch: the fixed build's, said in the detail
            epoch, assumed = fe, assumed or bool(fe)
        version, _, rel = p['vr'].partition('-')
        older = rpmver.compare((epoch, version, rel), (fe, fv, fr)) < 0
        rows.append(core.evidence('Installed', f"{p['name']} {rpmver.show(epoch, version, rel)}" + (f" ({p['arch']})" if p['arch'] else '') + (': older than the fixed build' if older else ''), hf.INSTALLED_RPMS))
        if older:
            old.append(p)
    if assumed:
        rows.append(core.evidence('Epoch', f"not recorded by sos: taken as {fe}, the fixed build's", DNF_LIST))
    if not old:
        return core.not_affected('The fixed build or a later one is installed.', rows)
    stream = DIST.search(fr)
    other = sorted({m.group(1) for m in (DIST.search(p['vr']) for p in old) if m and stream and m.group(1) != stream.group(1)})
    if other:
        rows.append(core.evidence('Minor release', f"the installed build is of {', '.join(other)}: an extended-support stream can carry its own fixed build", hf.INSTALLED_RPMS))
    first = old[0]
    return core.affected(f"{first['name']} {first['vr']} is older than the fixed {fixed_text}.", rows)


RULES = {'rpm_fixed': rpm_fixed}


def signs_for(entry):
    """The entry's sign with its link to the Log Viewer: the entry's logs selected, searched for its term."""
    logs = (entry.get('signs_link') or {}).get('logs')
    if not entry.get('signs') or not logs:
        return None
    what = ', '.join(logs['sources'])
    return core.sign(entry, sc.log_link('Open the Log Viewer', logs['sources'], logs['term'], what), core.SIGN_NOTE)


def evaluate(directory):
    """[(entry, result)] of the sosreport's entries."""
    return core.evaluate(REPORT, RULES, sc.Report(directory))


def parse(directory):
    results = evaluate(directory)
    out = core.objects(results, {entry['id']: ACTIONS_PACKAGES for entry, _res in results if entry['detect']['rule'] == 'rpm_fixed'}, signs_for)
    out['_page'] = PAGE
    remember((sc.TAB, SUB, report_root(directory)), core.findings_of(results))
    return out


def findings(directory):
    return recall((sc.TAB, SUB, report_root(directory)), lambda: parse(directory)) or [finding('info', *core.NOT_A_SCAN)]
