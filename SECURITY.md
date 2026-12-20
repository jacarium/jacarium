# Security policy

Security is a priority in Jacarium. Thank you for helping keep it and its
users safe.

## Reporting a vulnerability

**Please don't report security issues in public issues, discussions or
pull requests.**

Report them privately through GitHub instead:
[**Report a vulnerability**](https://github.com/jacarium/jacarium/security/advisories/new)
(the "Security" tab of the repository, then "Report a vulnerability").

Please include:

- what the issue is and what an attacker could do with it;
- the steps to reproduce it, or a proof of concept;
- the version of Jacarium (Settings > About) and where it runs: the desktop
  app (and your operating system) or a self-hosted server.

I'll acknowledge your report within 3 days, keep you updated while I work
on a fix, and credit you in the release notes if you'd like. A High or
Critical issue gets a fix release within 30 days of the report; lower
severities go into the next regular release. Please give me that time before
disclosing the issue publicly.

## Supported versions

Security fixes go into the latest release. Please update to it before
reporting, in case the issue is already fixed.

| Version | Supported |
|---|---|
| Latest release | Yes |
| Older releases | No |

## How Jacarium is kept secure

- **Vulnerability scanning.** Jacarium is scanned against known
  vulnerabilities and kept up to date. Its own code is checked too, not only
  the packages it relies on.
- **Software supply chain.** Every dependency, and its dependencies, is
  checked: scanned for vulnerabilities and end-of-life software, and
  verified against its licence. The controls are listed below.
- **Privacy checks.** Every release is scanned so that no personal data,
  secrets or real screenshots end up in the published source.
- **Tests.** Jacarium is built test-first, with tests for its security
  checks, sign-in and data isolation between accounts - and for the
  supply-chain controls themselves (`tests/github_workflows.test.py`,
  `tests/release_sign.test.py`).

## Supply-chain controls

What a release of Jacarium is made of, and how you can check it. The
[Verify this release](#verify-this-release) below has the copy-paste
commands.

| Control | What it is |
|---|---|
| **Build provenance, SLSA Build L3** | The installers, the container image and the SBOMs are built by the reusable workflow [`.github/workflows/build.yml`](.github/workflows/build.yml) on GitHub-hosted runners. The build jobs have no signing permission; a separate job that runs no project code signs the provenance (GitHub artifact attestations, Sigstore). `gh attestation verify --signer-workflow jacarium/jacarium/.github/workflows/build.yml` pins that builder. |
| **SBOMs** | SPDX and CycloneDX JSON for every installer platform and every image architecture, generated with Syft, attached to the release and attested (`--predicate-type https://spdx.dev/Document/v2.3`). The image's full SPDX lists every file (~18 MB) and exceeds the 16 MiB attestation limit, so the attested SBOM of each image is its package-level copy, `...image-<arch>.packages.spdx.json` (every package, licence, PURL and package relationship, no file entries; `filesAnalyzed: false`), attached next to the full documents. |
| **Image signatures** | The pushed manifest list and both architecture images are signed with cosign, keyless (GitHub OIDC, Fulcio, Rekor); the certificate identity is the reusable workflow at the release tag. The SPDX SBOM is also attached to the image as a cosign attestation. |
| **Verified before publishing** | The release job verifies every attestation with the GitHub CLI before the draft release is created; a release whose attestations do not verify is not created. |
| **Offline verification** | Every attested release file has its Sigstore bundles attached beside it as `<file>.intoto.jsonl` (one per line: the provenance, and for an installer the SBOM and VEX attestations), verified from disk by the release job before they are attached, so `gh attestation verify <file> --bundle <file>.intoto.jsonl ...` needs no access to GitHub's attestation store. The same files are what the OpenSSF Scorecard's Signed-Releases check reads (asset names only). Releases before 3.4.8 received theirs through `scripts/backfill-release-bundles.sh`, which verifies every bundle the same way before uploading it. `slsa-verifier` does not read these bundles (its `verify-artifact` takes the slsa-github-generator's provenance, and it is no longer maintained); the GitHub CLI is the verifier. |
| **Signed source** | The release commit and tag in the public repository are signed with SSH; the public keys are in [`.github/allowed_signers`](.github/allowed_signers): `git -c gpg.ssh.allowedSignersFile=.github/allowed_signers verify-tag vX.Y.Z`. |
| **Pinned, verified tooling** | GitHub's own actions (`actions/*`, `github/codeql-action`) and one explicit exception, `ossf/scorecard-action` in `scorecard.yml` (the only way to publish Scorecard results, which the badge needs), each pinned to a full commit; `tests/github_workflows.test.py` fails on anything else. Third-party tools (Syft, cosign, Grype, OSV-Scanner) run as pinned binaries whose sha256 is recorded in [`.github/tools.env`](.github/tools.env) and whose upstream signature or SLSA provenance is checked before use - never `curl \| sh`. |
| **Code scanning** | CodeQL (JavaScript / TypeScript and Python, the security-extended queries; the test suite `tests/` and the screenshot tooling `scripts/screenshots/`, which do not ship, are not analysed: [`.github/codeql/codeql-config.yml`](.github/codeql/codeql-config.yml)) on every push and pull request to main and weekly; the OpenSSF Scorecard weekly and on every push, published to api.scorecard.dev. Dependabot proposes version updates with a seven-day cooldown. |
| **Vulnerability scanning** | OSV-Scanner over the three lock files on every push and pull request (a finding fails the job unless the VEX says it does not apply); Grype over the image archives at build time, failing on High / Critical findings with a fix the VEX does not cover (findings without a fix in RHEL are reported, not blocking); a weekly Grype re-scan of the latest release's SBOMs against the current database, with the findings in one tracking issue - a CVE published after a release is flagged without a rebuild. `npm audit` in the test suite (`tests/npm-audit-clean.test.mjs`, the root app and jacarium-central) in two tiers: what is shipped (`--omit=dev`: the installers, the container) must be clean at Moderate and above; the whole tree with the build, lint and test tooling must be clean at High and Critical, and its Moderates and Lows are printed on every run with the advisory, the copy and its dependency path, without failing. A dev-only finding is still in the lock file OSV-Scanner reads, so it gets a `not_affected` decision in `vex/decisions.yaml` with the reason (minimatch in electron-builder's tree, for one), which is why the two checks agree. |
| **VEX** | An [OpenVEX](https://openvex.dev) document per release, `jacarium-X.Y.Z.openvex.json`, generated by `scripts/vex.py` from the reviewed [`vex/decisions.yaml`](vex/decisions.yaml) and validated against the OpenVEX 0.2.0 schema: `not_affected` only with a justification verified in the code or the deployment, `affected` with the pending fix named. Attached to the release, attested on every installer (`--predicate-type https://openvex.dev/ns/v0.2.0`) and on the image (also as a cosign attestation); the scanners read it. |
| **Dependency policy** | In general no package version younger than 7 days is installed (`.npmrc` `min-release-age`, `backend/lock-requirements.sh`, pip `--uploaded-prior-to`, Dependabot's cooldown); base images are pinned by digest and at least a week old. The security lane: a version that fixes a published advisory (a CVE / GHSA / PYSEC / RHSA / GO id reported by Grype, OSV-Scanner, `npm audit` or GitHub) may be installed once it is at least 2 days old, per package, provided the publisher matches the previous version's (or the move to trusted publishing is documented), the registry signature and the provenance where it exists check out (npm provenance, PyPI attestations, Red Hat's RPM signature and the RHSA date, the Go checksum database), the code diff is reviewed (no new dependency, install script, or network / file / eval / exec use beyond the fix), and the entry is written in [`docs/security/urgent-updates.md`](docs/security/urgent-updates.md). The tooling enforces it: `scripts/urgent-dep-update.cjs` for npm, `scripts/verify-pypi-release.py` through `backend/lock-requirements.sh --past-cooldown`, `scripts/verify-rpm-update.sh` and `scripts/verify-go-module.sh`, each refusing on a red flag. Younger than 2 days only on the maintainer's explicit decision (`--force`), said so in the entry. |
| **Least privilege** | Every workflow job declares its own permissions; no secret is stored for the registry (the Quay robot is federated with the workflow's OIDC identity). |

| **Reproducible image build** | Two builds of the same commit produce the same layers except one: the rpm database's install times in the `microdnf install` layer (measured file by file, `docs/security/reproducible-builds.md`). A weekly workflow rebuilds the current commit twice and fails on any other difference. The desktop installers are not reproducible and are not claimed to be; their provenance is what makes them verifiable. |

Everything above is in place; nothing is claimed early. What is not done:
fuzzing (no fuzz targets in this codebase yet) and reproducible desktop
installers.

## Verify this release

With the [GitHub CLI](https://cli.github.com/)
(`gh`), [cosign](https://docs.sigstore.dev/cosign/system_config/installation/)
and git; replace `<file>` with a downloaded installer and `X.Y.Z` with the
version:

```bash
# an installer or SBOM: who built it, from which commit, on which runner
gh attestation verify <file> --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --deny-self-hosted-runners
# its SBOM attestation
gh attestation verify <file> --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --predicate-type https://spdx.dev/Document/v2.3
# its VEX attestation (the statement is also attached to the release as jacarium-X.Y.Z.openvex.json)
gh attestation verify <file> --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --predicate-type https://openvex.dev/ns/v0.2.0
# offline: the attestations are attached beside every file as <file>.intoto.jsonl. Without any network, fetch
# the Sigstore trust root on a connected machine first (gh attestation trusted-root > trusted_root.jsonl) and
# add --custom-trusted-root trusted_root.jsonl
gh attestation verify <file> --bundle <file>.intoto.jsonl --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --deny-self-hosted-runners

# the container image: provenance, then the cosign signature, the SBOM and the VEX attestations
gh attestation verify oci://quay.io/zerodayz/jacarium:X.Y.Z --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --deny-self-hosted-runners
cosign verify quay.io/zerodayz/jacarium:X.Y.Z \
  --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation --type spdxjson quay.io/zerodayz/jacarium:X.Y.Z-amd64 \
  --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation --type openvex quay.io/zerodayz/jacarium:X.Y.Z \
  --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com

# the source: the signed release tag and commit, in a clone of the repository
git -c gpg.ssh.allowedSignersFile=.github/allowed_signers verify-tag vX.Y.Z
git -c gpg.ssh.allowedSignersFile=.github/allowed_signers verify-commit vX.Y.Z^{commit}
```

## Running Jacarium securely

Jacarium is offline by default. The only network request the app can make on
its own is the optional update check (off by default, Settings > About): a
plain request to api.github.com for the list of releases, with nothing about
you or your installation in it.

The spell checker makes none either. On Windows and Linux, Electron would
download its Hunspell dictionaries from Google's CDN on the first run; the
desktop app ships them instead (English US, UK and Australian, Czech, Slovak, taken from
the Electron release it is built on and pinned by sha256 in
`electron/spellcheck-dictionaries.json`, verified at build time and again
before they are copied into your profile) and points the download at a local
URL that cannot be fetched. On macOS the system's own spell checker is used
and nothing is shipped. The provenance and the checks are in
[docs/security/spellcheck-dictionaries.md](docs/security/spellcheck-dictionaries.md).

If you self-host it:

- For access away from home, connect to your home server through your own
  VPN. Never publish its port on the internet.
- Traffic is encrypted, but stored data isn't, so use disk encryption such as
  FileVault or LUKS.
- Keep the app and your server on the latest release.
- You run and secure your installation yourself; Jacarium is provided
  without warranty under the [AGPL-3.0 licence](LICENSE).

The self-hosting guide has the details:
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

### Single sign-on (optional)

A self-hosted server can let accounts sign in through an OpenID Connect
identity provider (docs/SELF_HOSTING.md, "Single sign-on"). It is off unless
configured. What it defends against, and what it leaves to you:

| Threat | What Jacarium does |
|---|---|
| Someone at the provider takes over a local account by choosing its username or email | An account is matched by the provider's issuer and the subject (`sub`) only. Names and emails in a token never select an existing account. Linking needs the account's own password plus a sign-in at the provider, or an administrator's approval of one provider-verified email, used once |
| Anyone with an identity at the provider gets an account | Default deny: only linked accounts sign in. Creating accounts at sign-in is opt-in, and allow-lists (group, verified email domain, required claim) apply to every SSO sign-in |
| A token grants itself the administrator role | No claim does unless an administrator group is configured; a grant is audited |
| Login CSRF, or an answer replayed or delivered to another browser | The round-trip starts with a guarded POST from the app. State, nonce, the PKCE verifier and what it is for are sealed (AES-CBC with HMAC-SHA256, a key the server generates) into an HttpOnly, Secure, `__Host-` cookie that lives ten minutes; the callback needs that cookie, for exactly that state, once. A link or a confirmation completes only for the session that asked |
| A forged or stale ID token | Verified with PyJWT: RS256, PS256 or ES256 only (no `none`, no HMAC), the key by `kid` from the provider's JWKS, issuer, audience, `azp`, expiry and issue time with one minute of leeway, and the nonce. PKCE (S256) and the client secret go to the token endpoint. https is required for the issuer and its endpoints |
| A stolen session gives the account a password of the thief's | An account without a password sets its first one only within ten minutes of a fresh sign-in at the provider; linking and unlinking need the current password |
| The provider's error text used for phishing on the sign-in page | Nothing the provider or the address bar says is shown: the page maps a short code to its own text |
| The provider is down, or the SSO settings are wrong | Passwords keep working; with passwords restricted to administrators, administrators still sign in with theirs, and `reset-password` on the host always works |

Left to you: the provider's own security (who can create identities there,
its MFA, whether it verifies emails), keeping the client secret private
(`sso.env` on the data volume, or a container secret), and ending sessions:
removing someone at the provider stops their next SSO sign-in, but their open
Jacarium sessions and linked desktop profiles last until they expire or an
administrator ends them (Settings > Users) or disables the account.
