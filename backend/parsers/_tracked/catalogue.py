# The Tracked Issues catalogue: Security > Tracked Issues of a must-gather and of a sosreport.
# A short, selected list of public issues. It is not a complete feed and not a vulnerability scan.
#
# THE RULES (docs/tracked-issues.md; scripts/tracked-issues-check.py enforces them, tests/tracked_issues_check.test.py
# runs it, scripts/release.cjs runs it before a release is tagged):
#
#   1. Public information only. Nothing from a page that needs a login, nothing under embargo.
#   2. Own wording, short. No copied vendor text, YAML or commands. A command in a hint is one we wrote ourselves.
#   3. KCS and other subscriber content are never cited or linked (access.redhat.com/solutions, /articles, /kb):
#      not as a source, not in any other field, not in a text. A hint is written from the public pages alone.
#   3a. Mitigation advice is one line at most: `mitigation`, one sentence of at most 20 words, our own, written
#      "Per <public id>: <action>" with its own public `mitigation_source`. Only what that source states: the
#      setting or the action - no YAML, no command list, nothing invented. No public mitigation: exactly
#      "No public mitigation yet." The Mitigated verdict is a fact read from the report (`mitigations`), not advice.
#   3b. Signs of exploitation are a hint, never proof: `signs`, one line of at most 20 words that begins "Look for",
#      with `signs_link` - where the evidence is, as the page's own cross-link (the Audit page's filters of a
#      must-gather, the Log Viewer's sources and search of a sosreport) - and `signs_source`, the public URL that
#      describes the sign. Nothing invented: no public page describes one, no `signs`. A match is a possible sign;
#      no match does not show that the issue was not exploited.
#   4. Every entry cites at least one public source in `sources`. Red Hat security data is CC BY 4.0: the link is
#      the attribution.
#   5. Product names as facts only. No wording that implies an endorsement or a partnership.
#   6. No real host names, addresses or people in any text.
#
# This file is data only: the checker reads it without running it (ast.literal_eval), so no imports, no calls.
#
# An entry:
#
#   id            CVE-YYYY-NNNN, RHSB-YYYY-NNN, RHSA-YYYY:NNNN, BZ#NNN, GHSA-xxxx-xxxx-xxxx or JCR-YYYY-NNN (our own)
#   aliases       other public ids of the same issue (optional)
#   reports       ['mustgather'], ['sosreport'] or both
#   title         at most 12 words
#   product       what it affects, the product's own name
#   severity      Critical, Important, Moderate or Low - `rated_by` says whose rating it is; `cvss` is optional
#   summary       at most 40 words, our own
#   sources       public URLs (https, on the checker's allowlist)
#   extra_sources upstream pages outside the allowlist: [{'url': ..., 'why': ...}] (optional)
#   detect        {'rule': one of RULES, ...the rule's own data}
#   mitigations   [{'key': ..., 'text': ...}] - the signals the rule looks for in the report; [] when there is none
#   mitigation    the advice line (optional): "Per <id>: <action>." or "No public mitigation yet."
#   mitigation_source  the public URL (on the checker's allowlist) that states it; required with a "Per ..." line
#   signs         what to look for (optional): "Look for ...", at most 20 words
#   signs_link    {'audit': {filter: [values]}} for a must-gather - the Audit page's filters resource, name, verbs,
#                 user, status, category, q - and/or {'logs': {'sources': [names], 'term': text}} for a sosreport -
#                 the Log Viewer's names (secure*, messages*, audit/audit.log*, journal) and its search
#   signs_source  the public URL that describes the sign; `signs_generic: True` instead when no public page
#                 describes detection and the sign is only a "Look for" hint that follows from the entry's own
#                 public summary (never from a page that is not public)
#   fix           what to do, at most 20 words
#   hint          a read-only check to run when the report cannot tell (ours, no advice), at most 20 words
#   hints         {key: text} for one missing input each (optional), at most 20 words each
#
# The rules that detect (the code): 'eso_olm_classic' in parsers/mustgather/sec_tracked.py, 'rpm_fixed' in
# parsers/sosreport/sec_tracked.py. 'rpm_fixed' needs no code for a new entry: name the packages and the fixed
# build (epoch:version-release) per RHEL major release that the public erratum states.

RULES = ('eso_olm_classic', 'rpm_fixed')

ENTRIES = [
    {
        'id': 'CVE-2026-130877',
        'aliases': ['RHSB-2026-022'],
        'reports': ['mustgather'],
        'title': 'External Secrets Operator can send its token elsewhere',
        'product': 'External Secrets Operator for Red Hat OpenShift',
        'severity': 'Important',
        'rated_by': 'Red Hat',
        'cvss': '9.9',
        'summary': 'A user with namespace edit rights can make the operator send its own service account token to a server they choose, '
                   'through a secret store they write. Installs through OLM Classic are affected.',
        'sources': ['https://access.redhat.com/security/cve/CVE-2026-130877', 'https://access.redhat.com/security/vulnerabilities/RHSB-2026-022'],
        'detect': {'rule': 'eso_olm_classic'},
        'mitigations': [
            {'key': 'role_aggregation', 'text': 'OLMConfig cluster turns role aggregation off.'},
        ],
        'mitigation': 'Per RHSB-2026-022: turn off OLM role aggregation.',
        'mitigation_source': 'https://access.redhat.com/security/vulnerabilities/RHSB-2026-022',
        'signs': 'Look for secret stores created or changed by a namespace user, not by the operator.',
        'signs_link': {'audit': {'resource': ['secretstores'], 'verbs': ['create', 'update', 'patch']}},
        'signs_generic': True,
        'fix': 'No fixed release yet. Apply the mitigations of the Red Hat bulletin.',
        'hint': 'Check the operator on the cluster itself.',
        'hints': {
            'olm': 'Run: oc get csv,subscription -A | grep -i external-secrets',
            'build': 'Run: oc get csv -n external-secrets-operator -o yaml | grep -A1 provider',
            'olmconfig': 'Run: oc get olmconfig cluster -o yaml',
        },
    },
    {
        'id': 'CVE-2026-136270',
        'aliases': ['RHSA-2026:110819'],
        'reports': ['sosreport'],
        'title': 'glibc lets a local user gain the rights of a setuid program',
        'product': 'glibc on Red Hat Enterprise Linux 9',
        'severity': 'Important',
        'rated_by': 'Red Hat',
        'cvss': '7.8',
        'summary': 'glibc does not clean one environment variable for setuid programs. A local user who sets it can gain the rights of such a program.',
        'sources': ['https://access.redhat.com/security/cve/CVE-2026-136270', 'https://access.redhat.com/errata/RHSA-2026:110819'],
        'detect': {'rule': 'rpm_fixed', 'fixed': [{'rhel': 9, 'packages': ['glibc', 'glibc-common', 'glibc-minimal-langpack'], 'evr': '0:2.34-290.el9_9.2'}]},
        'mitigations': [],
        'fix': 'Update glibc to the fixed build or later.',
        'hint': 'Run on the host: rpm -q glibc',
    },
    {
        'id': 'RHSA-2026:111466',
        'aliases': ['CVE-2026-124709', 'CVE-2026-107494'],
        'reports': ['sosreport'],
        'title': 'OpenSSL security update for Red Hat Enterprise Linux 9',
        'product': 'OpenSSL on Red Hat Enterprise Linux 9',
        'severity': 'Important',
        'rated_by': 'Red Hat',
        'summary': 'One erratum fixes 13 OpenSSL CVEs on Red Hat Enterprise Linux 9. Red Hat rates the update Important.',
        'sources': ['https://access.redhat.com/errata/RHSA-2026:111466'],
        'detect': {'rule': 'rpm_fixed', 'fixed': [{'rhel': 9, 'packages': ['openssl-libs'], 'evr': '1:3.5.10-1.el9_9'}]},
        'mitigations': [],
        'fix': 'Update openssl-libs to the fixed build or later.',
        'hint': 'Run on the host: rpm -qi openssl-libs',
    },
]
