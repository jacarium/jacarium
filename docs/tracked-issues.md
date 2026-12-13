# Tracked Issues

Security > Tracked Issues is a short list of public issues: CVEs, bugs and vendor bulletins. Each is checked
against the report that is open. It is a selection, not a complete feed and not a vulnerability scan.

Every issue gets one verdict:

| Verdict | Meaning |
|---|---|
| Affected | The report shows the conditions of the issue and no mitigation. |
| Mitigated | The conditions are there, and a mitigation the entry names was seen. |
| Not affected | The report shows that a condition does not hold. |
| Can't tell | What the rule reads is not in the report. This is never a pass: the page says what to run. |

## The rules for an entry

1. **Public information only.** Nothing from a page that needs a login. Nothing under embargo.
2. **Own wording, short.** No copied vendor text, YAML or commands. A command in a hint is one we wrote.
3. **KCS and other subscriber content are never cited or linked.** No `access.redhat.com/solutions`, `/articles`
   or `/kb` URL in any field or text. A mitigation hint is written from the public CVE page and bulletin alone.
   **Mitigation advice is one line.** An entry may have one `mitigation`: one sentence of at most 20 words, in
   our own words, written "Per <public id>: <action>." (for example "Per RHSB-2026-022: turn off OLM role
   aggregation."), with its own `mitigation_source`, a public URL on the allowlist. It says only what that page
   states: the setting or the action. No YAML, no list of commands, nothing invented. When no public page gives
   one, the line is exactly "No public mitigation yet." The verdict Mitigated is separate: a fact the rule reads
   from the report, shown with its evidence. A hint for "Can't tell" is a short read-only check (`oc get`,
   `rpm -q`) that we wrote, not advice.
   **Signs of exploitation are a hint.** An entry may have `signs`: one line of at most 20 words that begins
   "Look for", a `signs_link` that opens the evidence with the filters set (the Audit page of a must-gather:
   `{'audit': {'resource': [...], 'verbs': [...]}}`; the Log Viewer of a sosreport: `{'logs': {'sources': [...],
   'term': ...}}`) and a `signs_source`, the public page that describes the sign. When no public page describes
   detection, `signs_generic: True` stands in its place: the sign is then only a "Look for" hint that follows
   from the entry's own public summary, and it cites no page. No public page describes one: no `signs`. A match is a possible sign, and no match
   does not show that the issue was not exploited. The audit logs are read on the Audit page only; without them
   the row says "Audit logs not collected" and what to run.
4. **Every entry cites a public source.** At least one URL in `sources`. Red Hat security data is CC BY 4.0, and
   the link is the attribution.
5. **Product names as facts.** No wording that implies an endorsement or a partnership.
6. **No real hosts, addresses or people** in any text.

The limits: a title has at most 12 words, a summary 40, a hint or a fix 20.

## The check

`scripts/tracked-issues-check.py` reads the catalogue and prints one `FAIL` line per problem, with its fix. It
rejects:

- a missing field, an unknown id format, an id that is listed twice;
- a source that is not https or not on the allowlist of public pages (cve.org, nvd.nist.gov,
  access.redhat.com/security and /errata, security.access.redhat.com/data, bugzilla.redhat.com,
  github.com/advisories, osv.dev); an upstream page goes to `extra_sources` with a reason;
- a KCS or subscriber page (`access.redhat.com/solutions`, `/articles`, `/kb`) anywhere in an entry - cite only
  public sources: the CVE record, Red Hat's public CVE page, errata, RHSB or security data, Bugzilla, GitHub
  advisories, OSV, upstream;
- a `mitigation` without a public `mitigation_source`, one that does not begin "Per <id of the entry>: ", is longer
  than one sentence or 20 words, or holds a list of commands, code or YAML;
- `signs` that does not begin "Look for", has no valid `signs_link`, has neither a public `signs_source` nor `signs_generic`, or has
  both, is over 20 words
  or holds code;
- a text over its limit, a text on several lines, a code or YAML block, a quoted passage;
- the words "Subscriber exclusive", "Red Hat Customer Portal - Access", "Internal", "Confidential", "Embargo";
- wording of an endorsement;
- an address outside the documentation ranges, a real host name, anything `scripts/privacy-scan.sh` finds;
- 12 or more consecutive words that are also in `.tracked-issues-phrases.local`.

The phrases file is optional and stays on your machine (git ignores it). Paste vendor text there that an entry must
not repeat. Never commit it.

The check runs in the test suite (`tests/tracked_issues_check.test.py`) and before a release is tagged
(`scripts/release.cjs tag`; `--skip-tracked-issues-check` skips it on purpose).

## Adding an entry

1. Open `backend/parsers/_tracked/catalogue.py` and copy an entry.
2. Fill it in from the public page, in your own words. Put the public URLs in `sources`.
3. A package issue of a sosreport needs no code: use the rule `rpm_fixed` with the packages and the fixed
   `epoch:version-release` per RHEL major release that the erratum states.
4. Any other issue needs a rule: a function in `backend/parsers/mustgather/sec_tracked.py` or
   `backend/parsers/sosreport/sec_tracked.py`, named in `RULES` there and in the catalogue.
5. Run `scripts/tracked-issues-check.py` and the tests `tests/tracked_issues_check.test.py`,
   `tests/mustgather_tracked_issues.test.py` and `tests/sos_tracked_issues.test.py`.

A rule that cannot find what it reads returns "can't tell" with a hint. It never returns a pass for missing data.
