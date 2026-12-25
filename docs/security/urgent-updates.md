# Urgent dependency updates

Every dependency installed past the 7-day rule (`.npmrc`'s `min-release-age`, the pip cooldown, the pinned base
image), with the checks that were run first. Since 2026-10-31 this is the **security lane** of the dependency
policy (SECURITY.md, "Dependency policy"): a version that fixes a published advisory (a CVE / GHSA / PYSEC / RHSA /
GO id reported by Grype, OSV-Scanner, `npm audit` or GitHub) may be installed once it is at least 2 days old, per
package, provided the publisher matches the previous version's (or the move to trusted publishing is documented),
the registry signature and the provenance where it exists check out, the code diff is reviewed (no new dependency,
install script, or network / file / eval / exec use beyond the fix), and the entry is written here. Younger than 2
days only on the maintainer's explicit decision, which the entry says. Before that date the entries below were
one-off exceptions the maintainer granted each time.

The checks are scripted, one tool per ecosystem, so the evidence in an entry is reproducible:
`npm run deps:urgent -- <name@x.y.z> --reason "<ids>" [--diff]` (scripts/urgent-dep-update.cjs: the publisher,
`dist.signatures`, SLSA provenance, the tarball diff, the age; it installs and writes the first draft of the entry),
`scripts/verify-pypi-release.py NAME OLD NEW [--diff] [--compare-tag OWNER/REPO@TAG]` (which
`backend/lock-requirements.sh --past-cooldown NAME==VERSION` runs first: the age, the metadata and PEP 740
publisher, the digests, the sdist / wheel diff, the dependencies, the project's git tag),
`scripts/verify-rpm-update.sh --cve CVE-... NAME-VERSION-RELEASE` (the erratum and its date from Red Hat's security
data, the RPM upgraded inside the base image and its signature) and `scripts/verify-go-module.sh MODULE VERSION`
(the checksum database record, the proxy's time and origin). Each exits non-zero on a red flag.

After an npm package comes in through the lane, Dependabot's update runs for anything that depends on it fail
until that version is 7 days old: Dependabot reads `.npmrc`, so `min-release-age` refuses the version the lock
file (or an override) pins as soon as the lock is regenerated (`npm error notarget No matching version found for
<name>@<version> with a date before ...`). `npm ci` from the lock is unaffected. This is expected and resolves on
its own; npm has no per-package exemption, and the 7 days stay. Once the version is past 7 days, "Check for
updates" on the Dependabot page re-runs it without waiting for the weekly schedule (first seen 2026-11-03:
electron-builder blocked by minimatch 11.0.3 until 2026-11-04 20:00 UTC).

## 2026-10-26 - certifi==2026.10.19, brotli==1.2.1, pillow==13.0.0, fastembed==0.9.1

Reason: Quay's scan of the published image (critical): pillow GHSA-8g5g-8vmr-9782, GHSA-w889-685w-c8fh,
GHSA-332p-7hrc-92wf, GHSA-5x8w-8jj5-q52h, GHSA-v9pv-5gc8-w2m6; brotli PYSEC-2026-4322 / GHSA-9v8h-qqgm-4m35; certifi
GHSA-6q48-6c7w-9gw2 / PYSEC-2026-4320. fastembed 0.9.1 is not a fix: it is the first fastembed that allows pillow 13
(0.8.0 to 0.9.0 pin `pillow<13`), so pillow 13 cannot be installed without it.

- certifi 2026.7.22 -> 2026.10.19: uploaded 2026-10-20 02:24 UTC, 6.3 days old. PEP 740 provenance on the sdist and
  the wheel, the same Trusted Publisher as 2026.7.22 (GitHub certifi/python-certifi, release.yml, environment
  release). No dependencies before or after. sdist: 19 -> 19 files, 5 changed (the version in `__init__.py`,
  `setup.py`, `cacert.pem`, the two PKG-INFO), nothing added or removed, no new risky call.
- brotli 1.2.0 -> 1.2.1: uploaded 2026-10-22 13:57 UTC, 3.8 days old. No PEP 740 provenance (1.2.0 had none either);
  the project page lists the maintainers google_opensource, eustas, anthrotype (unchanged); the sdist's `c/` and
  `python/` trees are identical to the GitHub tag v1.2.1 (118 files, only the generated egg-info differs). No
  dependencies. sdist: 200 -> 200 files, 5 changed (`c/common/version.h`, `c/dec/decode.c`, `c/include/brotli/decode.h`,
  the two PKG-INFO - the decoder fix); the manylinux cp314 wheel differs only in the compiled `_brotli` module. No
  new risky call.
- pillow 12.3.0 -> 13.0.0: uploaded 2026-10-16 22:15 UTC, 9.5 days old (older than the cooldown; the bypass is for
  fastembed). PEP 740 provenance on the sdist and the cp314 wheels for macOS arm64, manylinux x86_64 and aarch64,
  the same Trusted Publisher as 12.3.0 (GitHub python-pillow/Pillow, wheels.yml, environment release-pypi). No
  runtime dependencies before or after; requires-python 3.10 -> 3.11. sdist: 1723 -> 1728 files, 339 changed (a
  major release: 75 C/H files, the PIL plugins, tests and docs), 12 added (test images for the advisories, the 13.0.0
  release notes, a raqm data header), 7 removed (test images, an install script, a libtiff patch); `setup.py`,
  `pyproject.toml` and `MANIFEST.in` changed for the version and the Python floor; no new risky call. Pillow 13's
  breaking changes (I-mode PNG clipping, `get_child_images` moved, `ImageColor.getcolor` premultiplied, removed
  `Image._show` / `ImageCms` product fields / `ExifTags.IFD.Makernote`) touch nothing here: no Jacarium module imports
  PIL; pillow is installed only because fastembed requires it (its image models, which Jacarium never loads).
- fastembed 0.8.0 -> 0.9.1: uploaded 2026-10-24 18:23 UTC, 1.6 days old. No PEP 740 provenance (0.8.0 had none
  either); PyPI's project page was behind its bot challenge, so the maintainers could not be read; the sdist's
  `fastembed/` tree is identical to the GitHub tag v0.9.1 (69 files), whose release (2026-10-24 18:32 UTC) names
  the same changes. The dependency set is unchanged (huggingface-hub, loguru, mmh3, numpy, onnxruntime, pillow,
  py-rust-stemmers, requests, tokenizers, tqdm - markers reworded, pillow `<13` -> `<14`); the project moved its
  build to uv (`[tool.uv.build-backend]`, pure-Python wheel, no build hook); the author list now also names the
  original author (NirantK). sdist: 64 -> 75 files, 11 added (new model classes: potion static embeddings,
  SigLIP, LateOn, inference-free SPLADE, safetensors / external-data helpers), 42 changed; the new and changed
  modules import nothing beyond the dependency set and the standard library; no new risky call. 0.9.0 / 0.9.1
  changes that matter here: built-in models download from Hugging Face only, and the default model
  `BAAI/bge-small-en-v1.5` now resolves to `Qdrant/bge-small-en-v1.5-onnx-Q` (since 0.8.1) - the model is
  re-downloaded into the new cache directory on first use; mean-pooling models return float32 (not float64).
  Functional check: the RAG tests (tests/rag_*.test.py) and the lock consistency test after the install.

filelock 3.32.5 -> 4.2.2 moved in the same lock run, within the cooldown (uploaded 2026-10-18, 8.1 days; Quay named
4.2.1 as the fix; 4.2.2 is the newest under the cutoff): the same Trusted Publisher (GitHub tox-dev/filelock,
release.yaml, environment release), no dependencies, new `ctypes` / `socket` use in `_util.py` (the hard-link
owner lookup of the new read-write lock; huggingface_hub uses `FileLock` only).

Lock: `backend/lock-requirements.sh --past-cooldown certifi==2026.10.19 --past-cooldown brotli==1.2.1
--past-cooldown pillow==13.0.0 --past-cooldown fastembed==0.9.1 --upgrade-package filelock` (fastembed bumped in
requirements.txt, where it is direct); the lock changed in exactly those five lines. Checks after the install: see
the commit.

## 2026-10-26 - base image ubi9/python-314 1-1792864219 (ca-certificates 2026.2.92)

Reason: CVE-2026-114406 (critical) in ca-certificates 2025.2.80_v9.0.305-91.el9, fixed in RHEL 9.8 by
2026.2.92_v9.0.319-90.3.el9_8 (the one CRITICAL the local trivy scan of the image left after the Python fixes
above). Only the ubi9/python-314 build 1-1792864219 (2026-10-24) carries it - the 2026-10-22 build 1-1792671590
still has the old bundle - so the image moved to a build two days old; the user approved this one-off exception
to the seven-day rule for the critical fix.

- Registry: pulled from registry.access.redhat.com, pinned by its manifest-list digest
  sha256:840cb26cf8d90055a9d7811953773d7a4204ce9fb82ef34a0775a1bb26a3a892.
- Red Hat's signatures (simple signing, published at access.redhat.com/webassets/docker/content/sigstore) of the
  amd64 manifest sha256:00042efeae337876121f99333e29731b7191d76bd9a233c719abeea02ef23d98 and the arm64 manifest
  sha256:3c2bef569683edca80c50e5cc9b7ce82360a770b7554bfce72521eb3bdee651b verified with gpg against Red Hat's
  release key 2, fingerprint 567E347AD0044ADE55BA8A5F199E2F91FD431D51 (the published fingerprint; the key file
  taken from /etc/pki/rpm-gpg of the base image already in use, because the key downloads from
  access.redhat.com/security/data answered with a web page): GOODSIG / VALIDSIG, the signed payloads naming
  exactly those digests and registry.access.redhat.com/ubi9/python-314, creator konflux-signing.
- RPM difference to the previous base 1-1792067380 (2026-10-15): 469 -> 470 packages, 18 changed, 1 added, 0
  removed - ca-certificates 2025.2.80_v9.0.305-91.el9 -> 2026.2.92_v9.0.319-90.3.el9_8; expat and expat-devel
  2.5.0-6.el9_8.5 -> .7; httpd, httpd-core, httpd-devel, httpd-filesystem, httpd-tools, mod_ldap, mod_lua,
  mod_session, mod_ssl 2.4.62-13.el9_8.6 -> .9; emacs-filesystem 27.2-18.el9_8.2 -> .3; kernel-headers
  5.14.0-687.58.1 -> 687.60.1.el9_8; openssh and openssh-clients 9.9p1-12 -> 13.el9_8; environment-modules
  5.3.0-2.el9 -> el9_8.1; perl-URI 5.09-3.el9 -> el9_8.1; added perl-Unicode-Normalize. Every change is a RHEL
  9.8 erratum; python3.14 stays 3.14.8-1.el9_8 and openssl-libs 3.5.8-2.el9_8.
- Side effect: of the 67 OS findings the previous scan marked "fix available" (expat CVE-2026-77214, the four
  httpd CVEs, emacs-filesystem CVE-2026-96442, the ca-certificates one and the rest), every one is gone - trivy
  on the new image: 0 OS findings with a fix available, 235 HIGH without one (RHEL has no fix yet: kernel-headers,
  libX11, util-linux, libbrotli, ...), no CRITICAL; the image went from 311 to 244 HIGH+CRITICAL findings. The
  remaining non-OS findings are unchanged (Caddy's Go toolchain, pip's vendored copies).

Checks after the build: tests/container-deploy.test.mjs builds and drives the image (121 checks), rpm -q inside
shows ca-certificates 2026.2.92_v9.0.319-90.3.el9_8, a TLS smoke test with the image's Python reaches pypi.org
and quay.io through the system bundle (/etc/pki/tls/cert.pem, ssl's default context) and through requests /
certifi, and refuses a self-signed certificate; deploy-podman-machine passes.

## 2026-10-27 - body-parser@2.4.0 (the root and jacarium-central)

Reason: GHSA-27r3-jxmh-p828 (denial of service through trailing bytes after a compressed request body; high),
the same advisory the 1.x line needed 1.20.9 for. Express 5 brought body-parser 2.3.0 into both trees; the fix
for the 2.x line, 2.4.0, was published 2026-10-22 and was 5 days old. The user approved this one-off exception
for exactly `body-parser@2.4.0`; nothing else went past the cooldown.

Run: `npm run deps:urgent -- body-parser@2.4.0 --reason GHSA-27r3-jxmh-p828` in the root, and the script's
`main()` with `repoDir` pointed at jacarium-central (it has no option for a second tree). Both runs stopped on
the same four red flags, read and then passed with `--force`:

- The publisher changed: 2.3.0 was pushed by the maintainer's own account (`ulisesgascon`); 2.4.0 was published
  by GitHub Actions through npm Trusted Publishing (OIDC), with the same maintainer recorded as the approver.
  2.4.0 therefore carries what 2.3.0 did not have: a SLSA v1 provenance attestation naming the source
  `https://github.com/expressjs/body-parser` at `refs/tags/v2.4.0`, the workflow
  `.github/workflows/npm-publish.yml`, the builder `https://github.com/actions/runner/github-hosted`, the
  commit b4744d739e1e2e5257f2ddac31eed191aa5152a4 and the tarball's sha512 - decoded by hand from the
  registry's attestation bundle and matching the script's reading. The registry signature (key
  SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U) is the same key as 2.3.0's; `npm audit signatures` is
  clean in both trees. A move from a personal publish to the project's own publishing workflow with provenance
  is a stronger position than before, not a weaker one.
- Three dependency ranges moved: content-type ^2.0.0 -> ^2.1.0, iconv-lite ^0.7.2 -> ^0.7.3, qs ^6.15.2 ->
  ^6.16.1. No new package: both locks already held content-type 2.1.0 (74 days old), iconv-lite 0.7.3 (115
  days) and qs 6.16.1 (12 days), and the lock diff of each tree is the one body-parser entry. The
  devDependencies changed too (eslint 9, neostandard), which the tarball does not carry.

The tarball diff, read by hand (6 files changed, none added or removed; no install script - `scripts` holds
lint and test only; no new child_process / fs / net / eval / env use): the fix is in lib/read.js. The
decompression stream (gzip / deflate / br, and zstd where Node has it) used to stay piped to the request after
the body had been read, so bytes arriving after the compressed member reached a stream nobody listened to any
more; 2.4.0 unpipes and destroys that stream once the body is in, attaches a no-op error listener to it and
calls `req.resume()` so the request is drained and can finish. The same file also checks the charset before the
decompression stream is created (an unsupported charset could otherwise leave a decoder piped with no error
listener), adds zstd, and takes `getCharset` over from lib/utils.js; lib/types/json.js tightens the strict
first-character check (an all-whitespace body no longer matches); lib/types/urlencoded.js is a shorthand
rewrite; README.md documents the behaviour. Nothing touches what the two servers rely on (express.json with a
50 MB limit; the servers keep that line unchanged, tests/audit-mitigations.test.mjs sees to it).

Local check: an Express app on each unpacked tarball, driven with a compressed JSON body followed by trailing
bytes (gzip, deflate and brotli; the bytes in the same packet and in a later one; a second request on the same
kept-alive connection afterwards). On this machine's Node (24) neither version stalls, crashes or leaves the
connection unusable, so the issue could not be reproduced here; the fix is the stream handling above, which the
diff shows is in place.

After the install: .npmrc still min-release-age=7 in both trees; lockfile: 1 entry changed in each, body-parser's
own, integrity = registry; npm audit: 0 vulnerabilities in both; npm audit signatures: ok; the test-only packages
reinstalled with --no-save, lockfiles untouched. The pin is an `overrides` entry `body-parser: ^2.4.0` in each
package.json; it can be removed at the next lock refresh after 2026-10-29, when 2.4.0 resolves on its own.
tests/npm-audit-clean.test.mjs is green again; tests/express5-servers.test.mjs accepts the override only when it
pins 2.4.0 or later.

## 2026-10-29 - the ubi9-minimal image (3.5.2): the base image, xz-libs, golang.org/x/net

The container image moved from ubi9/python-314 to ubi9-minimal with Red Hat's python3.14 (deploy/Containerfile),
which settles the findings the scanners kept reporting against packages nothing in the image ran: the system
Python 3.9 (CVE-2026-19445 / 19553 / 12345), python3-urllib3 (CVE-2026-97687 / 97689), libbrotli
(CVE-2026-111497) and dnf are simply not in the image any more (the Containerfile checks that they stay absent),
and the Caddy build takes go-jose v4.1.6 for GHSA-mgcc-cww5-fp2q (published 2026-10-14, fifteen days old: no
exception needed). The user granted a one-off exception to the seven-day rule for the three items below, so the
image can ship on 2026-10-29; `.npmrc` and the pip cooldown are untouched, nothing else went past the rule.

1. **The base image, ubi9-minimal 9.8-1792742033** (manifest list
   sha256:2d4c4551af6831dcd26bbf86108c4385de5183ec8fe6b5868f6f9640fe47f4ed, built 2026-10-23: six days old).
   The newest build with the ca-certificates 2026.2.92 fix for CVE-2026-114406 that was also at least a week
   old did not exist (the 2026-10-13 build carries the old bundle; the 2026-10-26 build was three days old).
   Provenance: pulled from registry.access.redhat.com by that digest; Red Hat's simple-signing signatures
   (access.redhat.com/webassets/docker/content/sigstore) of the amd64 manifest
   sha256:0e40cd75c9a128b6b9db185c8220193dc46e86dbf97815555df255c622683570 and the arm64 manifest
   sha256:085bcde1479c7f6f3d1229575dec6ad4bf45d4c2ce4bd227f4f43a901fa3897c verified with gpg against Red Hat's
   release key 2 (fingerprint 567E347AD0044ADE55BA8A5F199E2F91FD431D51, the key file from the base image's own
   /etc/pki/rpm-gpg): GOODSIG / VALIDSIG, both made on 2026-10-23, the signed payloads naming exactly those
   digests and registry.access.redhat.com/ubi9/ubi-minimal. The image's labels: name ubi9/ubi-minimal, version
   9.8, release 1792742033; 109 RPMs, ca-certificates 2026.2.92_v9.0.319-90.3.el9_8.
2. **xz-libs 5.2.5-8.el9_8.1** (RHSA-2026:89749, published 2026-10-26: three days old; the RPM built 2026-10-02),
   for CVE-2026-34743 (a buffer overflow / denial of service in liblzma's index handling, moderate) in the
   5.2.5-8.el9_0 every UBI 9 base carries. liblzma is in the image's execute path - the sos report parser opens
   an uploaded report's `.xz` files through Python's lzma module, and an uploaded archive is untrusted input
   (vex/decisions.yaml had it as affected since 3.5.0). Applied as `microdnf ... upgrade xz-libs` in the
   Containerfile's microdnf layer, named explicitly (no blanket update; tests/container_reproducible.test.py
   refuses any other `upgrade`), followed by `rpm -q xz-libs-5.2.5-8.el9_8.1` so a build without the fixed
   version fails. Provenance: served by ubi-9-baseos-rpms (Red Hat's own repository, no subscription) and
   checked by microdnf (gpgcheck=1, the key in the image); in the built image `rpm -qi xz-libs` shows
   Signature RSA/SHA256, 2026-10-21, Key ID 199e2f91fd431d51 (release key 2), Vendor Red Hat, Inc., Source RPM
   xz-5.2.5-8.el9_8.1.src.rpm. The VEX marks CVE-2026-34743 fixed from 3.5.2. The line can go when a later
   ubi9-minimal build carries 5.2.5-8.el9_8.1 or newer itself.
3. **golang.org/x/net v0.62.0** in the Caddy build (XNET_VERSION; published 2026-10-27: two days old), for the
   two advisories Grype reported against 0.60.0 after the move (both rated Unknown, so the gate would not have
   stopped): GO-2026-6860 / CVE-2026-78661, a quadratic slowdown when x/net/html's parser coalesces adjacent
   text nodes, and GO-2026-6866 / CVE-2026-97045, the renderer missing an ancestor's namespace transition when
   it emits raw text, so a crafted document could be re-parsed differently from how it was rendered. Whether
   any Caddy module in the image reaches x/net/html was not verified (the Caddyfile enables no templates), so
   the module is upgraded rather than argued away. Provenance: the Go checksum database record 70195880 -
   `golang.org/x/net v0.62.0 h1:18ELalfM5+XNRwzM2nYqXsZQ9ByS1uhj2O/U7+5jqRY=` and `/go.mod
   h1:WgDCOTH8iwtB66T4/GfI94AHo/hhdb7Hah9NDseQfiI=` - which the build checks (GOSUMDB is on, GOFLAGS=-mod=mod
   with `go get` from the module proxy); the proxy's origin for the version is go.googlesource.com/net at
   commit 3de643db506517b3e652a13cc0b56034cea6b8e6, tag refs/tags/v0.62.0 (the golang/net mirror carries the
   same tag). `caddy build-info` in the image shows `dep golang.org/x/net v0.62.0`, which the Containerfile
   asserts. The VEX marks both advisories affected before 3.5.2 and fixed from it.

Checked for anything else with an available fix, under the same grant: the Grype gate on the built image
(`--ignore-states not-fixed,wont-fix`, the 3.5.2 VEX) lists nothing but the two x/net lines above, and a dry-run
`microdnf upgrade` in the built image finds no newer RPM in the UBI repositories for the installed set - so
nothing else went past the rule.

## 2026-10-29 - the container's Node.js 24.21.0 -> 24.22.1 (CVE-2026-111497)

Approved by the maintainer as part of the same day's grant for the brotli flaw ("brotli2shell"). The v3.6.0
release's Grype gate found Node.js 24.21.0 - copied into the runtime image for the central server - affected by
CVE-2026-111497 (Critical, listed in CISA's Known Exploited Vulnerabilities catalog): Node bundles its own
brotli decoder. Node.js 24.22.1 (released 2026-10-20, nine days before, a security release) fixes it by
cherry-picking the upstream brotli fix into the bundled copy (`deps: brotli: cherry-pick 0ed4268a4401abcb44720963`
in the v24.22.1 changelog), so `process.versions.brotli` still reads 1.2.0; no Node.js release reports 1.2.1.
The application's Python `brotli` package is 1.2.1.

What went past the rule: the image `docker.io/library/node:24.22.1-bookworm-slim`, rebuilt on 2026-10-28 (one
day old), pinned by its manifest-list digest
`sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c`; the Node.js release itself is outside
the cooldown. The image's `node` reports v24.22.1, and the Grype gate on the rebuilt arm64 image (the 3.6.0
VEX, `--ignore-states not-fixed,wont-fix --fail-on high`) reports "No vulnerabilities found".

**Follow-up, 2026-10-29:** body-parser 2.4.0 cleared the seven-day cooldown at 11:39 UTC, so the temporary
`"body-parser": "^2.4.0"` overrides are removed from both package.json files. Express 5's own `body-parser
^2.2.1` now resolves to 2.4.0 under `min-release-age=7` - both lock files are unchanged and hold 2.4.0, and
`npm audit` stays clean.

## 2026-10-31 - the security lane: follow-redirects@1.16.2, joi@17.13.9, pyasn1==0.6.5 (curl-minimal left)

The first batch under the lane, the day it was decided. The Grype gate on the 3.7.0 arm64 image with the
current database (built 2026-10-31T06:18Z) listed six findings with a fix: pyasn1 0.6.4 (four High) and
curl-minimal / libcurl-minimal 7.76.1-40.el9_8.8 (CVE-2026-8932, Medium); `npm audit` listed two High in the
root's dev dependencies (follow-redirects, joi, both reached through wait-on). Ages are as of 2026-10-31 12:35
UTC. Nothing else went past the rule: `.npmrc` and the pip cooldown stay at 7.

1. **follow-redirects 1.16.1 -> 1.16.2** (npm, dev-only: wait-on > axios; the existing override moved to
   `^1.16.2`). GHSA-mrwp-f3q8-3g9p / CVE-2026-116689 (High): `sensitiveHeaders` arrays from another realm were
   discarded, so custom credentials could follow a cross-host redirect. Published 2026-10-25 21:32 UTC, 5.6 days
   old. Publisher `rubenverborgh`, the same account as 1.16.1; two registry signatures (npm's key
   SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U, the same as 1.16.1's); no provenance (1.16.1 had none).
   No dependencies before or after, no install script. Diff (`--diff`): 3 files changed, none added or removed -
   index.js replaces the local `isArray` (`value instanceof Array`, false for an array from another realm) with
   `Array.isArray` at the one place `options.sensitiveHeaders` is checked and drops the helper; README.md adds the
   maintainer's funding notice ("maintenance paused until funding found"); package.json the version. No new
   child_process / fs / network / eval / env use. The notice is worth knowing: the package is a transitive
   development dependency here, nothing in the shipped application loads it.
2. **joi 17.13.8 -> 17.13.9** (npm, dev-only: wait-on; a new override `^17.13.9`). GHSA-4528-x5fx-h6hg /
   CVE-2026-118772 (High): a quadratic-time split in `string().email({ multiple: true })`. Published 2026-10-28
   10:04 UTC, 3.1 days old. Publisher `marsup`, the same account as 17.13.8; two registry signatures with the same
   key; no provenance (17.13.8 had none). Dependencies unchanged (@hapi/hoek, @hapi/topo, @sideway/address,
   @sideway/formula, @sideway/pinpoint), no install script. Diff: 5 files changed, none added or removed -
   lib/types/string.js builds the separator regex only when `multiple` is set and no longer lets the leading
   `\s*` start inside a whitespace run (`(?:(?<!\s)\s+)?[,]\s*`); lib/messages.js refuses `__proto__` as a
   language code in `compile()` and `merge()`; lib/types/keys.js creates the rename target with
   `Object.create(null)`; dist/joi-browser.min.js is the rebuilt bundle (+172 bytes, the same changes);
   package.json the version. No new risky use. 17.13.9 is the `latest-17` line (wait-on 7.2.0 wants `^17.11.0`;
   the fix for 18.x is 18.3.1).

   After the install: `.npmrc` still min-release-age=7; the lockfile changed in exactly the two packages' entries,
   integrity equal to the registry's; `npm audit`: 0 high / critical (19 moderate remain: minimatch and glob
   through electron-builder and the eslint tooling, not in scope); `npm audit signatures`: ok; the test-only
   packages reinstalled with --no-save, lockfile untouched. tests/npm-audit-clean.test.mjs is green.
3. **pyasn1 0.6.4 -> 0.6.5** (the image and the desktop venv; pulled in by google-auth through pyasn1-modules,
   used when the Google Calendar sign-in parses keys and certificates). GHSA-2qm8-x737-gmw5 / CVE-2026-119196,
   GHSA-9m75-vc3g-4x39 / CVE-2026-119195, GHSA-fm9c-5rcf-2q5p / CVE-2026-119194 and GHSA-mm57-4v3p-rchx /
   CVE-2026-119197 (all High, published 2026-10-30: quadratic CPU use when decoding constructed BIT STRING,
   constructed OCTET / character strings and indefinite-length ANY, binary REAL mantissas, and schemaless
   containers with colliding long tags). Uploaded 2026-10-27 06:32 UTC, 4.3 days old.
   `scripts/verify-pypi-release.py pyasn1 0.6.4 0.6.5 --diff --compare-tag pyasn1/pyasn1@v0.6.5`: no PEP 740
   provenance on either version's files; the release metadata unchanged (author Ilya Etingof, maintainer "pyasn1
   maintenance organization" / Christian Heimes); the project page's maintainer accounts droideck, etingof, ilya,
   tiran; the sdist's and the wheel's sha256 equal to the index's; sdist 155 -> 156 files, 10 changed
   (CHANGES.rst, the two PKG-INFO, SOURCES.txt, `pyasn1/__init__.py` for the version, `pyasn1/codec/ber/decoder.py`,
   four test modules), 1 added (`tests/codec/test_decoder_schemaless.py`); wheel 38 -> 38 files, the same two
   modules and the dist-info metadata; no dependencies before or after, no build-hook change (pyproject.toml
   untouched, no setup.py); the `pyasn1/` tree of the sdist and of the wheel identical to the GitHub tag v0.6.5
   (32 modules); no new subprocess / network / eval / ctypes / env use. The decoder.py diff is the four fixes:
   constructed BIT STRING fragments are assembled into one bytearray with bit-level bookkeeping
   (`_appendFragment`) instead of re-prepending a growing BitString; OCTET STRING / character-string fragments
   and the indefinite-length ANY body are collected in a list and joined once; the REAL mantissa is read with
   `int.from_bytes`; the schemaless container decoder stops adding tag sets after two distinct ones.
   Compatibility: pyasn1-modules 0.4.2 requires `pyasn1<0.7.0,>=0.6.1`, `pip check` is clean, google-auth 2.56.3
   imports, tests/google_calendar_auth.test.py and google-calendar-optional pass. Lock:
   `backend/lock-requirements.sh --past-cooldown pyasn1==0.6.5` (the script ran the verifier first - no red flag -
   and kept the approved exceptions exempt); the lock changed in that one line (plus its cutoff header), and
   `backend/cooldown-exceptions.txt` gained the line with the advisories and dates.
4. **curl-minimal / libcurl-minimal 7.76.1-40.el9_8.8 -> el9_8.9: left as is.** CVE-2026-8932 (Moderate per Red
   Hat, Medium in Grype, non-blocking: libcurl could reuse a pooled connection after mTLS client-certificate
   options changed). `scripts/verify-rpm-update.sh --cve CVE-2026-8932 curl-minimal-7.76.1-40.el9_8.9
   libcurl-minimal-7.76.1-40.el9_8.9`: the fix for RHEL 9 is RHSA-2026:92907, first released 2026-10-30 01:23
   UTC - 1.5 days old at the check, under the lane's 2-day floor, so the Containerfile is unchanged. Everything
   else is in place for when it is old enough: inside the pinned ubi9-minimal base, `microdnf upgrade` brings
   both RPMs to 7.76.1-40.el9_8.9.aarch64, signed RSA/SHA256 on 2026-10-13 with Red Hat's release key 2
   (199e2f91fd431d51), vendor Red Hat, Inc., built 2026-09-24 from curl-7.76.1-40.el9_8.9.src.rpm, and the
   erratum's fixed list carries both packages for aarch64 and x86_64. In the image libcurl serves only the
   HEALTHCHECK's `curl -fsk` to localhost and microdnf at build time; nothing alters client-certificate options
   between transfers. From 2026-11-01 01:23 UTC the pair can be added to the Containerfile's `microdnf ... upgrade
   xz-libs` line with an `rpm -q curl-minimal-7.76.1-40.el9_8.9 libcurl-minimal-7.76.1-40.el9_8.9` check, under
   the lane.

Also run, as the first real use of the new tool: `scripts/verify-go-module.sh golang.org/x/net v0.62.0` confirms
the 2026-10-29 entry - checksum database record 70195880, `h1:18ELalfM5+XNRwzM2nYqXsZQ9ByS1uhj2O/U7+5jqRY=` and
go.mod `h1:WgDCOTH8iwtB66T4/GfI94AHo/hhdb7Hah9NDseQfiI=`, the proxy's time 2026-10-27T19:00:16Z and origin
go.googlesource.com/net at refs/tags/v0.62.0, commit 3de643db506517b3e652a13cc0b56034cea6b8e6; no change.

The gate before and after, on the arm64 image built from this commit (`--vex vex/jacarium-3.7.0.openvex.json
--ignore-states not-fixed,wont-fix --fail-on high`, database 2026-10-31): before, six findings - the four pyasn1
High and the two curl-minimal Medium - and exit 2; after, the two curl-minimal Medium alone and exit 0.


## 2026-11-03 - curl-minimal / libcurl-minimal 7.76.1-40.el9_8.9 (CVE-2026-8932), the security lane

RHSA-2026:92907 (Moderate), released 2026-10-30 01:23 UTC, 4.2 days old when applied - past the lane's 2 days.
Checked with `scripts/verify-rpm-update.sh --cve CVE-2026-8932 curl-minimal-7.76.1-40.el9_8.9
libcurl-minimal-7.76.1-40.el9_8.9` inside the pinned ubi9-minimal base: both RPMs in the erratum's fixed list,
signed RSA/SHA256 with Red Hat's release key 2 (Key ID 199e2f91fd431d51), vendor Red Hat, source
curl-7.76.1-40.el9_8.9.src.rpm - no red flag. Added to deploy/Containerfile's `microdnf ... upgrade` step with an
`rpm -q` assertion of the exact versions.


## 2026-11-03 - minimatch 9.0.9 / 10.2.6 -> 11.0.3 (GHSA-g3hv-75wg-m249), the security lane, a targeted override

The 19 moderate findings of `npm audit` in the root were one advisory: GHSA-g3hv-75wg-m249 / CVE-2026-118764
(Moderate, published 2026-10-30 23:09 UTC) - minimatch's `**/..` transformation in firstPhasePreProcess() clones
glob parts inside a fixpoint loop and the second phase compares them pairwise, so a pattern can cost quadratic
CPU and memory; it runs at `optimizationLevel >= 2` (the default is 1). Fixed in 11.0.1 alone (commit 77a0f5c,
"limit \*\*/.. optimization pass to avoid quadratic explosion", 2026-10-27), nothing on the 3.x / 5.x / 9.x /
10.x lines. The tree had four copies, all dev-only (no production dependency of the app or the central server
uses minimatch): 10.2.6 hoisted (eslint 10.13.0 `^10.2.6`, @eslint/config-array `^10.2.4`, app-builder-lib
`^10.2.5`), 9.0.9 under @electron/universal (`^9.0.3`), 3.1.5 under @electron/asar, glob 7 and dir-compare, 5.1.9
under filelist (jake < ejs < app-builder-lib). Only the 9.x and 10.x copies contain the preprocessing passes
(`grep -rl firstPhasePreProcess node_modules` names exactly those two; the option came with minimatch 7.1), so
those two are replaced and the other two stay, decided `vulnerable_code_not_present` in vex/decisions.yaml. The
upstream releases that would carry the fix (eslint 10.14.0 of 2026-10-30, electron-builder 26.18.0 of
2026-10-29) still pin `^10.2.6` / `^10.2.5`, so no plain upgrade fixes it; npm's suggestion (electron-builder
20.23.1) is a downgrade and was ignored. Ages are as of 2026-11-03 10:40 UTC.

1. **minimatch 11.0.3** (the newest version at least 2 days old: 11.0.4 of 2026-11-02 04:50 UTC was 1.2 days).
   Published 2026-10-28 20:00 UTC, 5.6 days old. `npm run deps:urgent -- minimatch@11.0.3 --reason
   "GHSA-g3hv-75wg-m249" --dry-run --diff`: publisher `isaacs`, the same account as 10.2.6; two registry
   signatures (key SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U, the same as 10.2.6's); no provenance
   (10.2.6 had none); no install script; 10 files changed, 0 added, 16 removed (the `ast.*` and
   `brace-expressions.*` modules are gone - 11.0 matches each path portion with a Matcher instead of a RegExp);
   no new child_process / fs / network / eval / env use. Between 11.0.1 and 11.0.3: a dependency update, a cache
   of the 256 most recent patterns, lazier matcher creation (commits 322feb1, 52d2aec, 293267a).
   **Two red flags, both dependency changes**, on which the script stopped as it should: `brace-expansion
   ^5.0.8 -> ^5.0.12` (5.0.12, published 2026-09-14 by juliangruber, is what the tree already has through the
   existing `brace-expansion: ^5.0.8` override - no new resolution) and the new dependency
   `@isaacs/nonrecursive-glob-match ^1.0.3`, a package first published 2026-10-26 by the same `isaacs`; 1.0.3
   published 2026-10-28 19:50 UTC, 5.6 days old. Reviewed from its tarball (`npm pack` into an empty directory):
   no dependencies, no install script (`prepare` / `prepublishOnly` run only in the author's checkout), the
   files are `dist/` (CommonJS and ESM builds with maps, a minified copy) and `src/` (index.ts 27 KB,
   parse-class.ts 5 KB), 380 KB in all; the only import is its own parse-class.js - no Node built-in, no network,
   no eval; BlueOak-1.0.0; no `repository` field and no provenance, so there is no build to link it to beyond the
   publisher. Lock integrity: minimatch sha512-iny/40PEGkNJQ5/Pv6z3nm6…, nonrecursive-glob-match
   sha512-SI7kyKHq4XXDRozw+r9GlRZ…, both equal to the registry's `dist.integrity`. A new dependency is outside
   what the lane admits on its own ("no new dependency beyond the fix"), so this one is the maintainer's
   decision: the facts are here, the commit that carries it stands alone on the branch.

   **The override is targeted and pinned.** The script's own install would have written the plain key
   `minimatch`, which would also move glob 7's copy to 11 - and glob 7 reads what 11.0 removed (RegExp entries
   in `Minimatch.set`, their `_glob`), as do nothing else; dir-compare and filelist would survive but gain
   nothing. So the entry in package.json is `"minimatch@>=9.0.0": "11.0.3"`, the install was
   `npm install --min-release-age=0` once (.npmrc untouched, still 7), and the version is exact: the first try
   with `^11.0.3` resolved to 11.0.4, 1.2 days old, and was reverted. Lock diff: `node_modules/minimatch`
   (10.2.6) removed; 11.0.3 under @electron/universal (was 9.0.9), @eslint/config-array, app-builder-lib and
   eslint; `@isaacs/nonrecursive-glob-match` 1.0.3 added; nothing else. What the four consumers use of
   minimatch is in 11's API - `new Minimatch(pattern, options)`, `.match(path, partial)`, `.pattern`, `.negate`,
   `.set` read with `typeof entry === 'string'` (app-builder-lib's hasMagic), `minimatch(path, pattern,
   { matchBase: true })` (@electron/universal); none of the removed makeRe / regexp / AST / matchOne / slashSplit
   / debug. Proven: `npm run lint` 0 problems; `npm run build && npx electron-builder --dir` packages
   dist-electron/mac-arm64/Jacarium.app, tests/electron-package-files.test.mjs (21156 asar entries, every
   required file) and tests/packaged-app-smoke.test.mjs (the app launches isolated, reports 3.7.2, answers the
   home-server call) pass; tests/urgent-dep-update.test.mjs and tests/vex.test.py pass.

   After: `npm audit` 0 high / critical, 15 moderate - every one GHSA-g3hv-75wg-m249 through the 3.1.5 / 5.1.9
   copies (minimatch, glob, rimraf, temp, filelist, jake, ejs, dir-compare, @electron/asar, @electron/universal,
   electron-winstaller, electron-builder-squirrel-windows, app-builder-lib, dmg-builder, electron-builder); the
   four ESLint-side findings (eslint, @eslint/config-array, @eslint-community/eslint-utils,
   eslint-plugin-react-refresh) are gone. `npm audit signatures`: 809 verified registry signatures, 152
   attestations. tests/npm-audit-clean.test.mjs now requires every moderate-or-worse advisory to be a
   not_affected decision in vex/decisions.yaml for the next release, naming each copy the lock resolves inside
   the vulnerable range, and keeps this override exact. The override goes when eslint and electron-builder
   require minimatch 11 themselves.

   **Maintainer decision (2026-11-03):** the new transitive dependency `@isaacs/nonrecursive-glob-match` 1.0.3 goes
   beyond the security lane's "no new dependency" rule, so the guarded script stopped; it was reviewed by hand
   (above) and accepted explicitly by the maintainer. Dev tooling only - it is not in the installers or the image.
2. **minimatch 3.1.5 and 5.1.9: left, decided.** No fixed release exists on their lines; the vulnerable passes
   are not in them (checked in node_modules: neither has firstPhasePreProcess, secondPhasePreProcess or
   optimizationLevel). vex/decisions.yaml: the 2026-10-31 statement now covers 3.7.1 and 3.7.2 (the releases
   with all four copies), a new one from 3.7.3 names the two remaining copies as `vulnerable_code_not_present`.


## 2026-11-04 - the container's Node.js 24.22.1 -> 26.13.0 (the maintainer's explicit exception, not the lane)

Node.js 26.13.0 is the first LTS release of the 26 line ("Lithium", released 2026-10-28, npm 11.20.0;
Dependabot #1). **This is not a security fix**, so the security lane does not apply; the maintainer granted an
explicit exception to the seven-day rule for the image on 2026-11-04 (the image was 6.6 days old), and that
is why it is logged here. The image: `docker.io/library/node:26.13.0-bookworm-slim`, pinned by its
manifest-list digest `sha256:bc0a2afd3b74ce12222fc8bab99271e66257f021078f5f4a5d687a77d280c1d9` in
deploy/Containerfile's UI build stage - the stage whose `node` binary is copied into the runtime image for the
central server - with its two platform manifests `sha256:cd820d60a7f3ae057389f3e1bcf1a0ac09dd57c428fe14f191dcbc5c56ac5fe2`
(amd64, built 2026-10-28 20:55:51 UTC) and `sha256:29b974c22ff1c2508ca4c62da1414429b484a3d2a8f8f32520114c6975991eed`
(arm64, 2026-10-28 20:55:56 UTC), read from Docker Hub's registry (the manifest list and each image's config).
`.nvmrc` moves to 26.13.0 with it: the release workflow's UI build (build.yml, `node-version-file`) and
rebuild.sh read it, so the desktop UI is built with the same Node; Electron runs its own Node and is not
affected. The checks are in the commit that pins it: the arm64 image built with `--timestamp` as build.yml
does and scanned with the Grype gate as build.yml runs it, the container-deploy test, the central server's
(Express 5, Yjs, socket.io) tests on Node 26, `npm ci` / `npm run build` / the electron-builder `--dir`
packaging under Node 26, the reproducible-build, build-platform and workflow tests. `.npmrc` stays at 7.

One thing the first build found: the nodejs.org Node 26 binary links `libatomic.so.1` (the 24 binary did not),
which ubi9-minimal does not carry - the copied `node` failed to load in the runtime image. The runtime stage
now installs `libatomic` (11.5.0-14.el9, ubi-9-baseos-rpms, 26 kB) in its one microdnf step and runs
`node --version` right after the copy, so a binary whose libraries are missing fails the build rather than
the central server's first start.

## 2026-11-05 - the sweep after CVE-2026-115557: Python 3.14.10 in the installers, Electron 45.2.1 (the lane), Go 1.27.3, brotlicffi

The trigger: CVE-2026-115557 (GHSA-x547-2835-q547, Critical, published 2026-10-24) - CPython's `ssl` module gained a
denylist of the compromised eMudhra intermediate certificates, so a chain through one of them is refused whatever
the SSLContext says; fixed in 3.14.10 (and 3.11.18 / 3.12.16 / 3.13.18 / 3.15.2 / 3.16.0). The 4.0.1 **Linux**
installers (x64 and arm64) bundle CPython 3.14.9 in the PyInstaller-built backend; the backend makes outbound TLS
connections with `requests` (the update check against api.github.com, the AI endpoints, Jira, the workflow URL
fetches, Google Calendar), so the denylist matters there.

1. **The installers: `actions/setup-python` pinned to exactly `3.14.10`** (build.yml, one `PYTHON_VERSION` for the
   installers job, every platform). Not a lane update: the release is 10 days old (python.org 2026-10-25, the
   actions/python-versions build `3.14.10-40336797752` of 2026-10-26, with darwin-arm64, linux-x64 and linux-arm64
   builds in the manifest). What went wrong was the range: `python-version: '3.14'` lets setup-python take the
   3.14.x the runner image carries in its tool cache before it downloads anything, and the release run of 4.0.1
   (2026-11-04) shows it - "Successfully set up CPython (3.14.9)" on ubuntu-24.04 and ubuntu-24.04-arm,
   "(3.14.10)" on macos-26, whose image had no 3.14 to reuse. So **the macOS installer was not flagged because it
   really has 3.14.10**; but the macOS SBOM would not have shown it either way - Syft's binary cataloguer sees the
   Linux build's `libpython3.14.so` and lists `pkg:generic/python@3.14.9`, and it does not classify the macOS
   build's Python (the 4.0.1 macOS SBOM has no python package at all). **Windows: no Windows installer is built**
   (build.yml's matrix is linux-x64, linux-arm64, macos-arm64; the Windows targets in the packaging config are
   not built or published), so nothing to fix and nothing to assume. The build now proves the bundle: the frozen
   backend answers `flask-backend --runtime-version` (backend/app_standalone.py, before the app import),
   rebuild.sh compares it with the venv's Python after every PyInstaller build, build.yml fails the installers job
   when it is not the pin, and tests/bundled_python_version.test.py keeps the pin exact, at least 3.14.10, on the
   lock's minor, with the check step in place.
2. **The container: pending at Red Hat.** The runtime image's `python3.14` is 3.14.8-1.el9_8 (RHSA-2026:77021,
   2026-10-08). Red Hat's security data has no record of CVE-2026-115557 at all (the CVE endpoint answers "Not
   Found"; no python3.14 erratum since mentions it), so scripts/verify-rpm-update.sh has nothing to verify and
   no upgrade line is added. Not a VEX candidate: the container's backend makes the same outbound TLS
   connections, and `requests` verifies against certifi's bundle (2026.10.19, the emSign roots still in it), not
   the system store - so the base image's ca-certificates 2026.2.92_v9.0.319-90.3.el9_8 (RHSA-2026:88459,
   CVE-2026-114406, "distrust eMudhra intermediate CA certificates", already in the pinned base) does not reach
   it. Re-check Red Hat's data for a python3.14 erratum before each release; when one appears it goes through
   verify-rpm-update.sh and the microdnf upgrade line like curl did.
3. **Electron 45.1.0 -> 45.2.1, the security lane** (`npm run deps:urgent -- electron@45.2.1 --reason ...`):
   45.2.1 (2026-10-31, 4.9 days old) updates Chromium from 156.0.8078.49 to 156.0.8078.75, which carries the
   Chrome stable fixes of 2026-10-27 (52 CVEs, four Critical: CVE-2026-118306 FileSystem, CVE-2026-118331
   FileAPI, CVE-2026-118348 Skia, CVE-2026-118344 Layout; Electron names no CVE of its own for it). Publisher
   electron-nightly (the same as 45.1.0), 2 registry signatures, no provenance (Electron publishes none; as
   before), the tarball diff is checksums.json, electron.d.ts and package.json (the 275 "removed" files are the
   downloaded binary under node_modules/electron/dist, not part of the tarball). After: .npmrc still
   min-release-age=7; lockfile: 2 entries changed, all the named packages' own, integrity = registry; npm audit:
   0 vulnerabilities; npm audit signatures: ok; test-only packages reinstalled (playwright-core@1.64.1).
   The spell-check dictionaries follow (`--repin --min-age-days 2`, docs/security/spellcheck-dictionaries.md):
   a new zip digest, every file byte for byte the 45.1.0 pin's.

   **A script fix found on the way:** the lane installed `electron@^45.2.1` with `--min-release-age=0`, and npm
   resolved the caret to 45.2.3 - one day old, never assessed (the script then stopped at "electron@45.2.1 is
   not what the lockfile holds (45.2.3)", so nothing unchecked was kept). scripts/urgent-dep-update.cjs now
   installs the exact version (`--save-exact`; an `overrides` entry is exact too), which is what the checks
   assessed; package.json therefore pins `"electron": "45.2.1"`. tests/urgent-dep-update.test.mjs expects the
   exact form.

   Still pending on the Electron line: 45.2.2 (2026-11-03 19:31 UTC; Chromium 156.0.8078.80 with Chrome's
   2026-10-29 fixes - 21 CVEs, one Critical, CVE-2026-76024 MediaStream - and Node 24.22.2, not a security
   release) is lane-eligible from **2026-11-05 19:31 UTC**; 45.2.3 (2026-11-04, backported upstream fixes, no
   advisory named) from 2026-11-06 21:21 UTC.
4. **Go 1.27.2 -> 1.27.3 for the Caddy build** (deploy/Containerfile, golang:1.27.3-alpine of 2026-10-21 pinned by
   digest `sha256:d200d2dd76b03a99b52651fd1325aff7dcd35422c35c01bac56571b0507f3deb`, Alpine 3.24.3): not the
   lane, the toolchain is 16 days old. It is the fix of GO-2026-6809 / CVE-2026-111943 (crypto/x509 distrusts the
   compromised eMudhra intermediates), which vex/decisions.yaml has as not_affected (Caddy here verifies no
   peer certificate); the statement stays for the releases built with 1.27.2 and now says the toolchain moved.
   Verified in the built image: `caddy build-info` shows go1.27.3 and Grype reports nothing against the stdlib
   without the VEX.
5. **brotlicffi 1.2.0.2 -> 1.2.1.0 in backend/requirements.lock** (`backend/lock-requirements.sh
   --upgrade-package brotlicffi`, the regular rule: uploaded 2026-10-22, 14 days old): GHSA-9v8h-qqgm-4m35 /
   PYSEC-2026-4323, the Brotli decoder out-of-bounds write (CVE-2026-111497, "Node2Shell"). OSV flags the lock
   line; nothing of Jacarium's ever installs it - the pin carries the marker `platform_python_implementation ==
   'PyPy'` and every build is CPython (`brotli` 1.2.1, the CPython wheel, was fixed on 2026-10-26). Only the pin
   moved; the rest of the lock is unchanged.

**Looked at and left (eligibility dates):**

- **Caddy 2.11.7 -> 2.11.8** (2026-11-04 01:16 UTC): fixes five repository advisories - GHSA-r766-rf9f-588h (High:
  a `{host}`-based root escaped through dot segments in Host / :authority), GHSA-jf74-f69g-hcj9 (file_server
  serves the data directory when it falls back to ./caddy), GHSA-69hv-5jfc-mvmv (rewrite re-decodes
  `{http.matchers.file.remainder}`), GHSA-25cw-38mq-q7m6 (the file matcher resolves `/file/./` past suffix path
  rules), GHSA-f278-mgc7-46j3 (php_fastcgi authorization bypass). deploy/Caddyfile uses fixed roots (`/app/ui`,
  `/data/ui-assets`), HOME=/data, no rewrite, no php_fastcgi, and its path rules are prefixes over a public UI
  tree, so none of the five reaches this image; no CVE ids yet, nothing in OSV or Grype. **Lane-eligible from
  2026-11-06 01:16 UTC**; the release notes carry breaking changes (idle timeouts, config rejections) to read
  before the bump.
- **ubi9-minimal 9.8-1793578971** (2026-11-02, `sha256:dfa0eb04abc59221544e74862432496add1f491f915c9b531880f91affc0e12c`):
  against the pinned 9.8-1792742033 it carries exactly the xz-libs, curl-minimal and libcurl-minimal builds the
  microdnf upgrade line already installs, plus krb5-libs 1.21.1-10.el9_8.1 (no security erratum names it; Grype
  reports nothing against the pinned base's krb5-libs). Grype on the new base: no findings; on the pinned base:
  the three the upgrade line fixes. A clean-up bump, **from 2026-11-09 under the seven-day rule** - then the
  upgrade line and its `rpm -q` assertions can go.
- **Node.js**: the container's 26.13.0 is the newest 26 (no 26.13.x since 2026-10-28); 24.22.2 (2026-10-27) is not a
  security release and is Electron's concern (45.2.2 carries it); no November security release announced.
- **npm**: both tiers clean in both lockfiles (root and jacarium-central: `--omit=dev` at moderate, full at high);
  no open Dependabot alert.
- **Python**: OSV over the 111 pins of backend/requirements.lock finds only the brotlicffi line above.


## 2026-11-06 - Electron 45.2.2 (the lane), Caddy 2.11.8 (the lane), sqlite CVE-2026-119586 (VEX)

1. **Electron 45.2.1 -> 45.2.2, the security lane** (`npm run deps:urgent -- electron@45.2.2 --reason ...`,
   the exact-pin form). Reason: CVE-2026-76024 (Critical, use after free in MediaStream), CVE-2026-76025,
   CVE-2026-76026, CVE-2026-76027, CVE-2026-76028, CVE-2026-76029 (High) - Chrome's stable fixes of
   2026-10-29 (156.0.8078.79, 21 CVEs), carried by 45.2.2's Chromium 156.0.8078.80; 45.2.2 also takes Node
   24.22.2 (not a security release). Published 2026-11-03 21:43 UTC, 2.0 days old; publisher electron-nightly
   (as 45.2.1), 2 registry signatures, no provenance (Electron publishes none), the tarball diff is
   checksums.json, electron.d.ts and package.json. After: .npmrc still min-release-age=7; lockfile: 2 entries
   changed, all the named packages' own, integrity = registry; npm audit: 0 vulnerabilities; npm audit
   signatures: ok; test-only packages reinstalled (playwright-core@1.64.1), lockfile untouched; package.json
   pins `"electron": "45.2.2"`. The spell-check dictionaries follow (`--repin --min-age-days 2`,
   docs/security/spellcheck-dictionaries.md): a new zip digest, every file byte for byte the 45.2.1 pin's.
   **Not 45.2.3** (2026-11-04, backported upstream fixes, no advisory named): the seven-day rule, 2026-11-11.
2. **sqlite CVE-2026-119586, a VEX statement, no upgrade** (Red Hat: Important, sqlite-libs 3.34.1-11.el9_8
   "Affected", no fix; Grype reports it as not-fixed, so the gate ignores it). The flaw is a command injection
   in the sqlite3 command-line shell's `.recover` output (shell.c); the image has only sqlite-libs - no
   `sqlite` RPM, no `/usr/bin/sqlite3`, `command -v sqlite3` finds nothing - and the backend uses the library
   through Python's sqlite3 module. vex/decisions.yaml: not_affected, vulnerable_code_not_present, from 4.1.0,
   for `pkg:rpm/redhat/sqlite-libs@3.34.1-11.el9_8`. deploy/Containerfile's runtime stage now fails the build
   if `sqlite3` or the `sqlite` RPM appears, the container-deploy test checks the running container, and
   tests/container_reproducible.test.py keeps the Containerfile check. Red Hat lists its nodejs RPMs as
   affected too (they bundle SQLite); the image's Node is the nodejs.org 26.13.0 binary, whose `node:sqlite`
   (SQLite 3.54.0) exposes DatabaseSync / StatementSync / Session / backup and nothing like `.recover` or the
   shell's dot-commands - library code, the same reading; the central server does not use it anyway.

3. **Caddy 2.11.7 -> 2.11.8, the security lane** (`scripts/verify-go-module.sh github.com/caddyserver/caddy/v2 v2.11.8`,
   run 2026-11-06 01:17 UTC): checksum database record 70750915, `h1:E2pv1BoZ5bJaWqFkU6QvLa21iGAX8bDzlEQG4dDQ/Vc=`
   (go.mod `h1:r8BAzVRMkDEgSi6ckDR57rxeGvylYFeGZZZ8ut7N5hQ=`), proxy time 2026-11-03 23:25 UTC (2.1 days old), origin
   the tag refs/tags/v2.11.8 at 55996dfe05c10bb616ccdcc9bf5b8407a5be75b7 of github.com/caddyserver/caddy; no red flag.
   The release fixes GHSA-r766-rf9f-588h (High, a `{host}`-based root escaped by dot segments) and
   GHSA-jf74-f69g-hcj9, GHSA-25cw-38mq-q7m6, GHSA-69hv-5jfc-mvmv, GHSA-f278-mgc7-46j3 (Medium). None reaches the
   image's configuration: deploy/Caddyfile has fixed roots (/app/ui, /data/ui-assets) with HOME=/data, no `{host}`
   placeholder, no rewrite and no php_fastcgi, and its only path rules are prefix excludes over the public UI tree;
   its breaking changes (an invalid Host gets 400, a trailing-slash `file` candidate matches only a directory,
   `encode` ignores a request's no-transform, stricter validation of options this config does not use) change
   nothing here. Taken so the image carries no Caddy release with an open advisory. Not 2.11.9 (2026-11-05 01:30
   UTC: FastCGI hardening and a fix of 2.11.8's PHP-index regression, neither used here): next, from the lane's
   2026-11-07 01:30 UTC.

## 2026-11-07 - Caddy 2.11.8 -> 2.11.9, the security lane

`scripts/verify-go-module.sh github.com/caddyserver/caddy/v2 v2.11.9` (run 2026-11-07 01:31 UTC): checksum database
record 70814862, `h1:bhZtcRKQOq0fuLvEgCdPYvUxXyGn9kzjG4lh2332DTE=` (go.mod
`h1:jctG0eTy0tC4ST/Q7GIPKIfxox7mhSCtcwlwF82HLVM=`), proxy time 2026-11-04 23:05 UTC (2.1 days old), origin the tag
refs/tags/v2.11.9 at 0d98caea58f794f88e709b1bef2880996a471bca of github.com/caddyserver/caddy; no red flag. The
release is a follow-up to 2.11.8: the fix of 2.11.8's PHP directory-index regression and FastCGI hardening,
placeholders in path matchers compared case-insensitively, and backported fixes. deploy/Caddyfile uses no
php_fastcgi, no path-matcher placeholders and no file_server browse; taken so the image stays on Caddy's current
release with no open advisory. The Containerfile's build asserts the version (`caddy version`), and the pins of
x/net, chi, go-jose and klauspost/compress stay as they are.

## 2026-11-08 - glibc 2.34-284.el9_8.4 (RHSA-2026:95618), the security lane

The fresh Grype database of 2026-11-07 reported CVE-2026-8674 (the DNS stub resolver: a denial of service through a
long search domain in the configuration) and CVE-2026-89092 (an nscd stack overflow) against the base image's
glibc 2.34-283.el9_8; the erratum also fixes CVE-2026-86805 and CVE-2026-95818. Moderate; the image does not run
nscd, and its resolver configuration is the container runtime's, but the fix is taken so the image carries no
fixable glibc advisory. `scripts/verify-rpm-update.sh --cve CVE-2026-8674 --cve CVE-2026-89092
glibc-2.34-284.el9_8.4`, run 2026-11-08 07:46 AEST once the erratum was two days old (at 1.9 days, 06:15, it
correctly refused):

```
== CVE-2026-8674: public 2026-09-17T16:54:27Z severity Moderate
   Red Hat Enterprise Linux 9: RHSA-2026:95618 2026-11-05T00:00:00Z glibc-0:2.34-284.el9_8.4
== CVE-2026-89092: public 2026-09-11T01:23:01Z severity Moderate
   Red Hat Enterprise Linux 9: RHSA-2026:95618 2026-11-05T00:00:00Z glibc-0:2.34-284.el9_8.4
== RHSA-2026:95618: Red Hat Security Advisory: glibc security update
   released 2026-11-05T21:43:56+00:00 severity Moderate cves CVE-2026-8674,CVE-2026-86805,CVE-2026-89092,CVE-2026-95818
   age 2.0 days
   fixed: glibc-2.34-284.el9_8.4: aarch64, i686, ppc64le, s390x, src, x86_64
== registry.access.redhat.com/ubi9-minimal:9.8-1792742033@sha256:2d4c4551af6831dcd26bbf86108c4385de5183ec8fe6b5868f6f9640fe47f4ed: microdnf upgrade glibc
   glibc-2.34-284.el9_8.4.aarch64: signature RSA/SHA256, Fri Oct 30 22:08:29 2026, Key ID 199e2f91fd431d51
   vendor Red Hat, Inc., built Fri Oct 23 09:37:00 2026, source glibc-2.34-284.el9_8.4.src.rpm

no red flag
```

deploy/Containerfile's runtime stage upgrades `glibc glibc-common glibc-minimal-langpack` in its one microdnf
line and checks the exact versions with `rpm -q`; tests/container_reproducible.test.py names them among the
packages raised past the pinned base. The ubi9-minimal base bump due from 2026-11-09 will carry these and lets the
upgrade line go.


## 2026-11-09 - base image ubi9-minimal 9.8-1793578971: xz-libs and curl leave the upgrade line

The ordinary base bump (no exception: the build is from 2026-11-02 00:22 UTC, seven days old on 2026-11-09;
the 2026-11-05 and 2026-11-09 builds stay inside the rule). deploy/Containerfile's two ubi9-minimal stages
move from 9.8-1792742033 to 9.8-1793578971, pinned by the manifest-list digest
sha256:dfa0eb04abc59221544e74862432496add1f491f915c9b531880f91affc0e12c (the Docker-Content-Digest the
registry answers for the tag with the manifest-list media type; podman's RepoDigests agree; the list carries
amd64, arm64/v8, s390x and ppc64le). Against the previous base its 109 RPMs differ in three packages:
xz-libs 5.2.5-8.el9_0 -> 5.2.5-8.el9_8.1 (CVE-2026-34743, the lane item of 2026-10-29), curl-minimal /
libcurl-minimal 7.76.1-40.el9_8.8 -> 7.76.1-40.el9_8.9 (the lane item of 2026-10-30) and krb5-libs
1.21.1-10.el9_8 -> 1.21.1-10.el9_8.1. So `microdnf ... upgrade` and the `rpm -q` asserts drop xz-libs,
curl-minimal and libcurl-minimal - the base carries exactly the versions the asserts named - and keep glibc,
glibc-common and glibc-minimal-langpack: this base still has glibc 2.34-283.el9_8, the lane's 2.34-284.el9_8.4
(RHSA-2026:95618, 2026-11-08 above) is newer than it. tests/container_reproducible.test.py's allow-list of the
packages raised past the base is the three glibc packages now.

## 2026-11-12 - Electron 45.2.3, the ordinary lane (not an urgent update; recorded here because the Electron line is tracked here)

**Electron 45.2.2 -> 45.2.3** through the normal install (`npm install --save-exact electron@45.2.3`, .npmrc
min-release-age=7 untouched): published 2026-11-04 21:39 UTC, past the seven-day rule since 2026-11-11
21:39 UTC. The release is two commits over 45.2.2: "Backported fixes from upstream ANGLE, Chromium, Dawn,
FFmpeg, minigbm, PDFium, Skia and V8" (#55592, 120 cherry-picks, no advisory named) and a documentation
change (#55600). No API change; the runtime reports the same Chromium 156.0.8078.80 and Node 24.22.2.
Publisher electron-nightly (as 45.2.2), a registry signature, no provenance (Electron publishes none);
`npm audit signatures` ok, `npm audit` 0 vulnerabilities; the tarball keeps its nine files. Lockfile: electron's
own entry and the root pin alone. The spell-check dictionaries follow (`--repin` at the default seven days,
the asset 7.2 days old; docs/security/spellcheck-dictionaries.md): a new zip digest (`f4692e1b…`), every file
inside byte for byte the 45.2.2 pin's. **Not 45.3.0**: inside its seven days.

## 2026-11-12 - the 4.4.0 image build failed on glibc: the lane's upgrade pinned to its exact build (GLIBC_EVR), 2.34-290.el9_9 (RHSA-2026:98512) under the lane's floor

**What broke.** The release workflow's image build failed for amd64 and arm64: the UBI repositories moved
from RHEL 9.8 to 9.9 on 2026-11-11 and serve glibc-2.34-290.el9_9 alone - 2.34-284.el9_8.4, the build the
lane verified on 2026-11-08, is no longer served on either architecture (checked in throwaway containers from
the pinned base: "No package matches 'glibc-2.34-284.el9_8.4'" on both; the base still carries 283.el9_8).
`microdnf ... upgrade glibc glibc-common glibc-minimal-langpack` took 290, `rpm -q glibc-2.34-284.el9_8.4 ...`
failed ("not installed"), exit 3. The gate build of the same morning still got 284 - the repositories changed
between the two.

**The fix (deploy/Containerfile).** The one package raised past the base is upgraded by its exact
version-release: `ARG GLIBC_EVR`, used by the upgrade (`microdnf upgrade "glibc-${GLIBC_EVR}" ...`) and by the
`rpm -q` assert, so the image carries the vetted build whatever the repositories' newest is, and when the
repositories stop serving it the build fails in one place with the name of the missing build - never silently
with a newer, unvetted one. The packages installed by name (python3.14, python3.14-pip-wheel, openssh-clients,
sshpass, openssl, libatomic; the taskwarrior stage's build tools) keep floating with the base's repositories:
they are what the base ships, no lane decision stands behind a particular build, and a repository move must
not break the build; tests/container_reproducible.test.py checks the pinned form (the ARG, the upgrade and the
assert naming the same build).

**The pin: glibc 2.34-290.el9_9** (`scripts/verify-rpm-update.sh --cve CVE-2026-8674 --cve CVE-2026-86805
glibc-2.34-290.el9_9 glibc-common-2.34-290.el9_9 glibc-minimal-langpack-2.34-290.el9_9`). RHSA-2026:98512,
"glibc security, bug fix, and enhancement update", Moderate, released 2026-11-11 12:27 UTC, CVE-2026-86805,
CVE-2026-89092, CVE-2026-95818; all three packages among its fixed packages for x86_64 and aarch64; the RPMs
signed with Red Hat's release key 2 (199e2f91fd431d51), vendor Red Hat, built 2026-10-23 from
glibc-2.34-290.el9_9.src.rpm. Its changelog carries the 2.34-284 entry as well ("CVE-2026-8674: Denial of
Service via long DNS search domain"), so 290 holds every fix of RHSA-2026:95618 (the reason for 284.el9_8.4)
plus the 9.9 rebase. **Two red flags:** the advisory was 0.5 days old (the lane's floor is 2 days - under that
only on the maintainer's explicit decision, which the branch records here and leaves to the release), and Red
Hat's CVE-2026-8674 record names RHSA-2026:95618 (284.el9_8.4) as the RHEL 9 fix, not 98512 (the changelog
shows the fix is in 290 all the same). The alternatives: the base's 283.el9_8 (drop the upgrade - a step back
from 4.3.1's published image, which carries 284, and the four CVEs are Moderate, so the gate would still pass)
or waiting for 2026-11-13 12:27 UTC, when 98512 turns 2 days old. GLIBC_EVR is the one line to change.

**Decision (maintainer, 2026-11-12):** take 2.34-290.el9_9 now, under the lane's floor, as an explicit
exception, and release it as 4.4.1: the vetted 284 build can no longer be installed, 290 is signed by Red Hat
and carries every 284 fix, and the alternatives were a step back (283) or a day without a published 4.4 image.

**Verified:** `podman build --no-cache` for linux/arm64 and linux/amd64 as localhost/jacarium:4.4.1-<arch>:
both build, the `rpm -q` asserts pass, glibc / glibc-common / glibc-minimal-langpack are 2.34-290.el9_9 in
both. grype (database 2026-11-11T06:21Z, the newest offered; the 4.4.0 VEX; `--ignore-states
not-fixed,wont-fix --fail-on high`) on both saved images: "No vulnerabilities found", exit 0.

**Noted, not taken:** a UBI 9.9 base exists (ubi9-minimal:9.9-1793829856, created 2026-11-11 05:17 UTC) -
one day old, inside the seven-day rule; the util-linux lane (opens 2026-11-13 05:59 AEST) stays out of 4.4.1.

## 2026-11-13 - util-linux 2.37.4-28.el9_9.1 (RHSA-2026:97522 + RHSA-2026:98519), the security lane, pinned like glibc; mount and umount lose setuid

**The lane item.** RHSA-2026:97522, "util-linux security, bug fix, and enhancement update", Important, released
2026-11-10 19:59:42 UTC - CVE-2026-53613 (the setuid mount TOCTOU, the not_affected statement of 2026-11-12) and
CVE-2026-13595 (libblkid use-after-free in nested partition probing, Moderate) - fixes util-linux 2.37.4-28.el9_9;
two days old on 2026-11-12 19:59 UTC (05:59 AEST on the 13th). The repositories do not serve that build: they
serve **2.37.4-28.el9_9.1**, RHSA-2026:98519, "util-linux security update", Important, released 2026-11-11
12:29:49 UTC, CVE-2026-53615 (libblkid: validate EBR data) - the same source with one fix on top (its changelog
carries the 2.37.4-28 entry with both earlier CVEs). The verifier on 97522's own build stops at "installed
2.37.4-28.el9_9.1 != requested" (red flag: the repositories carry a newer build). The verifier on 98519 for the
four libraries the base carries (`scripts/verify-rpm-update.sh --advisory RHSA-2026:98519 libblkid-2.37.4-28.el9_9.1
libmount-2.37.4-28.el9_9.1 libuuid-2.37.4-28.el9_9.1 libsmartcols-2.37.4-28.el9_9.1`): all four among the erratum's
fixed packages for x86_64 and aarch64 (util-linux, util-linux-core and libfdisk too), signed with Red Hat's
release key 2 (199e2f91fd431d51, signatures of 2026-11-04), vendor Red Hat, built 2026-10-26 from
util-linux-2.37.4-28.el9_9.1.src.rpm; **one red flag: the erratum was 1.3 days old** (it turns two days old on
2026-11-13 12:29 UTC, 22:29 AEST) - under the lane's floor only on the maintainer's explicit decision, which the
branch records here and leaves to the release. (util-linux, util-linux-core and libfdisk are not in the base, so
the verifier's own `microdnf upgrade` cannot install them; in the image they arrive through openssh-clients'
dependency chain and are then pinned.)

**Decision (maintainer, 2026-11-13):** take 2.37.4-28.el9_9.1 now, under the lane's floor, as an explicit
exception, for 4.4.2: 97522's own build is no longer served, the `.1` build is signed by Red Hat and carries its
fixes plus CVE-2026-53615, and it also takes the setuid bit off mount and umount.

**The pin (deploy/Containerfile).** `ARG UTIL_LINUX_EVR=2.37.4-28.el9_9.1`; the lane's one `microdnf upgrade`
names the three glibc packages at GLIBC_EVR and the seven util-linux packages (util-linux, util-linux-core,
libblkid, libmount, libuuid, libsmartcols, libfdisk) at UTIL_LINUX_EVR, and `rpm -q` asserts each, so the image
carries exactly these builds and a repository move fails the build by name. What pulls util-linux in: the base
has only the four libraries; `openssh-clients` (the workflow SSH node's ssh binary) requires util-linux, which
brings util-linux-core and libfdisk; python3.14 needs libuuid alone. tests/container_reproducible.test.py checks
the pinned form.

**Hardening.** util-linux ships /usr/bin/mount and /usr/bin/umount setuid root. Nothing in Jacarium mounts (the
backend, the central server and Caddy never do; the container runs as uid 1001 without CAP_SYS_ADMIN), so the
runtime stage runs `chmod u-s` on both and asserts `test ! -u` at build time: a mount flaw has no privileged entry
point in the image at all. The other setuid / setgid files come from the base and stay as they are: su, chage,
gpasswd, newgrp, pam_timestamp_check, unix_chkpwd (shadow-utils / pam), write (tty), ssh-keysign (ssh_keys),
utempter (utmp) - none is used by the app either; they are the base's, and taking their bits is a separate
decision.

**VEX (vex/decisions.yaml, from 4.4.2).** CVE-2026-53613: the not_affected statement now names 4.4.0 and 4.4.1
(the releases that shipped the base's 2.37.4-25.el9 util-linux), and a `fixed` statement covers 4.4.2 onwards
with the seven packages at 2.37.4-28.el9_9.1 (the OSV check forbids both on one version). CVE-2026-13595 and
CVE-2026-53615: `fixed` from 4.4.2 the same way; whether the releases before 4.4.2 get a statement for
CVE-2026-13595 (Moderate: libblkid's nested partition probing, which nothing in Jacarium runs) is the
maintainer's call - the gate never blocked on it. vex/jacarium-4.4.2.openvex.json regenerated. scripts/vex.py's
OSV-Scanner and Grype ignore lists now take the release version (the CLI passes --version): a not_affected
statement about the releases before an upgrade no longer hides the id for a release that carries the fixed
build (the lists speak per release; tests/vex.test.py checks 4.4.1 against 4.4.2).

**Verified:** `podman build --no-cache` for linux/arm64 and linux/amd64 as localhost/jacarium:4.4.2-<arch>:
both build, the asserts pass, `rpm -q` shows the seven util-linux packages at 2.37.4-28.el9_9.1 and glibc at
2.34-290.el9_9, `stat` shows mount and umount as -rwxr-xr-x. grype (database 2026-11-12T06:20Z; the 4.4.2 VEX;
`--ignore-states not-fixed,wont-fix --fail-on high`): exit 0 on both - nothing High or Critical. **New in the
report, not taken (their own lanes):** the 9.9 repositories now carry fixes for libgcc / libstdc++ 11.5.0-14.el9
(CVE-2026-95619, CVE-2026-102010, CVE-2026-114691, CVE-2026-114690 - Medium; CVE-2026-115456 - Low; fixed in
11.5.0-16.el9_9 and 11.5.0-17.el9_9) and Go's stdlib GO-2026-6859 (go1.27.3 -> 1.27.4, severity not rated);
both appear for 4.4.1 as well, neither blocks the gate, each needs its own verifier run and lane decision.

## 2026-11-13 - base image ubi9-minimal 9.9-1794467051 and Go 1.27.4 for Caddy, both under the maintainer's explicit exception to the seven-day rule

**The exceptions.** The maintainer granted an explicit exception to the cooldowns for both items below
(recorded here as such); neither waited out the seven days.

**1. ubi9-minimal 9.8-1793578971 -> 9.9-1794467051** (the newest 9.9 build: Red Hat's catalog lists
9.9-1794467051 created 2026-11-12 09:29 UTC and 9.9-1793829856 of 2026-11-11 05:17 UTC; the newer one taken, 0.6
days old at the change). Pinned by the manifest-list digest
`sha256:baafce2d34783a28b4a472779f304e97e00f9d35c99553bc53b068b14344d9a9` - the Docker-Content-Digest the
registry answers for the tag with the manifest-list media type, the same digest the catalog shows for all four
architectures; the list carries amd64 (`sha256:27932e0a…`), arm64 (`sha256:8ba26675…`), s390x and ppc64le -
in both the taskwarrior and the runtime stage. Inside the new base (checked in throwaway containers, amd64 and
arm64 alike): glibc / glibc-common / glibc-minimal-langpack **2.34-290.el9_9**, libblkid / libmount / libuuid /
libsmartcols **2.37.4-28.el9_9.1**, libgcc / libstdc++ **11.5.0-17.el9_9** (RHSA-2026:98640 / 99632: CVE-2026-95619,
CVE-2026-102010, CVE-2026-114691, CVE-2026-114690, CVE-2026-115456 - the ten findings grype reported with a
fix), curl-minimal / libcurl-minimal 7.76.1-43.el9, systemd-libs 252-79.el9_9, xz-libs 5.2.5-8.el9_9.1, libxml2
2.9.13-18.el9_9.1, openssl-libs 3.5.9-1.el9_9, ca-certificates 2026.2.92; sqlite-libs stays 3.34.1-11.el9_8 (the
CVE-2026-119586 not_affected statement names that build and still holds) and krb5-libs 1.21.1-10.el9_8.1 (its
findings are not-fixed). `microdnf install openssh-clients` in the new base brings util-linux, util-linux-core
and libfdisk at 2.37.4-28.el9_9.1 on both architectures.

**Dropped and kept (deploy/Containerfile).** Both lane pins the base makes redundant are gone - GLIBC_EVR with
its upgrade and assert, UTIL_LINUX_EVR with its upgrade and the seven asserts. The mechanism stays in its
cleanest form: `ARG SECURITY_LANE_EVRS=""`, a space-separated list of name-version-release, one conditional
`microdnf upgrade ${SECURITY_LANE_EVRS}` and `rpm -q ${SECURITY_LANE_EVRS}` that run only when the list is not
empty - the next lane case is one line. util-linux, util-linux-core and libfdisk still arrive through
openssh-clients; they can only be as new as the base's util-linux libraries or newer (util-linux requires its
libraries at the same build), and `ARG UTIL_LINUX_MIN=2.37.4-28.el9_9.1` holds them to the lane's floor by rpm's
own version comparison (`rpm --eval "%{lua:print(rpm.vercmp(...))}"`), so a repository handing back anything
older fails the build by name. The setuid strip on mount and umount stays, with its assert; the runtime
comments describe the 9.9 base. tests/container_reproducible.test.py checks the new form (the list, the one
conditional upgrade using it alone, the floor, no GLIBC_EVR / UTIL_LINUX_EVR left, the setuid strip, the Go
version assert). VEX: no statement needed a new range - the util-linux statements were split on 2026-11-13
already (4.4.0 / 4.4.1 not_affected, fixed from 4.4.2), sqlite-libs keeps its build, and nothing in
vex/decisions.yaml names glibc, libgcc or libstdc++.

**2. golang:1.27.3-alpine -> 1.27.4-alpine** for the Caddy build stage (GO-2026-6859 / CVE-2026-97054: a header
race in net/http's HTTP/1 MaxBytesReader that crashes a server; Caddy is the internet-facing server). Pinned by
the manifest-list digest `sha256:0a5f7fe796599ff487605987432e7619ae45beeb2fba4c2ce0b907879932aebf` (Docker
Hub's digest for the tag, pushed 2026-11-10 18:33 UTC - 2.2 days old at the change; `podman manifest inspect`
lists amd64 `sha256:ea30e256…` and arm64 `sha256:e8e55b7b…`). The stage's assert now also checks the Go
version Caddy was built with (`caddy build-info` -> `go go1.27.4`, ARG GO_VERSION). x/crypto stays at v0.58.0:
GO-2026-5932 is in x/crypto/openpgp, and the Caddy binary links no openpgp package (checked in the built
binary: no `golang.org/x/crypto/openpgp` symbol), so nothing changes there.

**Verified (2026-11-13).** `podman build --no-cache` for linux/arm64 and linux/amd64 as `localhost/jacarium:4.4.2-<arch>`:
the asserts pass; in both images `rpm -q` answers glibc 2.34-290.el9_9, util-linux / util-linux-core / libfdisk /
libblkid / libmount / libuuid / libsmartcols 2.37.4-28.el9_9.1, libgcc / libstdc++ 11.5.0-17.el9_9, curl-minimal
7.76.1-43.el9, xz-libs 5.2.5-8.el9_9.1, systemd-libs 252-79.el9_9, openssl-libs 3.5.9-1.el9_9; `/usr/bin/mount` and
`/usr/bin/umount` are `-rwxr-xr-x`; `caddy build-info` reports `go go1.27.4` (Caddy v2.11.9). grype (database
2026-11-12T06:20Z, `--vex vex/jacarium-4.4.2.openvex.json`), full counts without `--ignore-states`: before, on
main's images (the 9.8 base, Go 1.27.3), 300 findings per architecture - High 24, Medium 171, Low 104, Unknown 1 -
of which 11 with a fix available (libgcc / libstdc++ x10 fixed in 11.5.0-16/17.el9_9, Go stdlib GO-2026-6859 fixed
in 1.27.4); after, 289 per architecture - High 24, Medium 163, Low 102 - with none fixable. Everything that
remains is not-fixed or wont-fix upstream. The gate (`--ignore-states not-fixed,wont-fix --fail-on high`): "No
vulnerabilities found", exit 0 on both. tests/container_reproducible.test.py 17/17, tests/vex.test.py 41/41,
self-hosting-examples 38/38, bundled_python_version 10/10, container-deploy (port 18444) green; lint 0 warnings;
privacy scan clean.

## 2026-11-16 - krb5-libs and rpm errata not yet in the UBI repositories (no lane upgrade possible); x/crypto v0.59.0 under the maintainer's exception; OpenTelemetry 1.47.0 for Caddy

**What the scanners report (2026-11-16).** Grype (database built 2026-11-15) on the 4.4.3 images, both
architectures: krb5-libs 1.21.1-10.el9_8.1 -> 1.21.1-10.el9_9.2 (RHSA-2026:99715, 2026-11-12: 19 CVEs, 14 High),
rpm / rpm-libs 4.16.1.3-40.el9 -> 4.16.1.3-43.el9_9 (RHSA-2026:99593, 2026-11-12: CVE-2026-84837 and
CVE-2026-78367, Medium) and GHSA-q7gw-24fr-5p69 on three OpenTelemetry modules in Caddy (Medium). Quay's Clair
adds GO-2026-5932 on golang.org/x/crypto v0.58.0. ubi9-minimal 9.9-1794467051 is still the newest base and
carries the old builds.

**1. krb5-libs and rpm: the security lane cannot run yet.** Both errata are past the lane's two days (3.1 and
3.4 days), and scripts/verify-rpm-update.sh confirms the erratum, its CVEs and the fixed builds - but the UBI
repositories do not serve them: `microdnf upgrade` inside the pinned base leaves 1.21.1-10.el9_8.1 and
4.16.1.3-40.el9 in place on arm64 and amd64, `microdnf upgrade krb5-libs-1.21.1-10.el9_9.2` answers "No package
matches", the RPMs answer 404 on cdn-ubi.redhat.com, and the baseos repodata there was last modified 2026-11-11.
The verifier's red flag is exactly that. So SECURITY_LANE_EVRS stays empty: pinning a build the repositories do
not have would fail the image build (the 4.4.0 glibc case). When the repositories catch up, the change is the
one line `ARG SECURITY_LANE_EVRS="krb5-libs-1.21.1-10.el9_9.2 rpm-4.16.1.3-43.el9_9 rpm-libs-4.16.1.3-43.el9_9"`
after a clean verifier run - or a newer base that carries them.

`scripts/verify-rpm-update.sh --advisory RHSA-2026:99715 krb5-libs-1.21.1-10.el9_9.2`:

    == RHSA-2026:99715: Red Hat Security Advisory: krb5 security, bug fix, and enhancement update
       released 2026-11-12T22:53:27+00:00 severity Important cves CVE-2026-107364,CVE-2026-107708,CVE-2026-107778,CVE-2026-107884,CVE-2026-111423,CVE-2026-112314,CVE-2026-112315,CVE-2026-112316,CVE-2026-112317,CVE-2026-112318,CVE-2026
       age 3.1 days
       fixed: krb5-libs-1.21.1-10.el9_9.2: aarch64, i686, ppc64le, s390x, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1794467051@sha256:baafce2d34783a28b4a472779f304e97e00f9d35c99553bc53b068b14344d9a9: microdnf upgrade krb5-libs
       krb5-libs-1.21.1-10.el9_8.1.aarch64: signature RSA/SHA256, Fri Oct  9 08:02:30 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Thu Oct  8 16:18:17 2026, source krb5-1.21.1-10.el9_8.1.src.rpm
    RED FLAG: krb5-libs: the repositories carry krb5-libs-1.21.1-10.el9_8.1.aarch64, not krb5-libs-1.21.1-10.el9_9.2
    1 red flag(s): read them before raising the package in deploy/Containerfile

`scripts/verify-rpm-update.sh --advisory RHSA-2026:99593 rpm-4.16.1.3-43.el9_9 rpm-libs-4.16.1.3-43.el9_9`:

    == RHSA-2026:99593: Red Hat Security Advisory: rpm security update
       released 2026-11-12T14:37:45+00:00 severity Moderate cves CVE-2026-78367,CVE-2026-84837
       age 3.4 days
       fixed: rpm-4.16.1.3-43.el9_9: aarch64, ppc64le, s390x, src, x86_64
       fixed: rpm-libs-4.16.1.3-43.el9_9: aarch64, i686, ppc64le, s390x, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1794467051@sha256:baafce2d34783a28b4a472779f304e97e00f9d35c99553bc53b068b14344d9a9: microdnf upgrade rpm rpm-libs
       rpm-4.16.1.3-40.el9.aarch64: signature RSA/SHA256, Mon Dec  1 08:31:28 2025, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Fri Nov 21 15:55:08 2025, source rpm-4.16.1.3-40.el9.src.rpm
       rpm-libs-4.16.1.3-40.el9.aarch64: signature RSA/SHA256, Mon Dec  1 08:31:28 2025, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Fri Nov 21 15:55:08 2025, source rpm-4.16.1.3-40.el9.src.rpm
    RED FLAG: rpm: the repositories carry rpm-4.16.1.3-40.el9.aarch64, not rpm-4.16.1.3-43.el9_9
    RED FLAG: rpm-libs: the repositories carry rpm-libs-4.16.1.3-40.el9.aarch64, not rpm-libs-4.16.1.3-43.el9_9
    2 red flag(s): read them before raising the package in deploy/Containerfile

**VEX for both (vex/decisions.yaml), checked against Red Hat's text for every CVE and the 4.4.3 image.** The
image has krb5-libs only (linked by libcurl-minimal, cyrus-sasl-lib and openssh-clients): no kadmind, krb5kdc,
kadmin or kinit, no libkadm5 / libkdb5, no krb5-pkinit, no keytab; libgssrpc.so.4 is on disk and no installed
package links it. Jacarium does no Kerberos or GSSAPI authentication and accepts none; the ssh client's Red Hat
default offers GSSAPIAuthentication, which stops at acquiring credentials (no cache, no keytab). All 19 krb5 CVEs
are not_affected: `vulnerable_code_not_present` where the code is in a daemon or library the image lacks
(CVE-2026-112316 libkadm5, 112317 libkdb5, 112318 and 107884 kadmind, 107708 the KDC, 71200 the KDC's PKINIT
plugin), `vulnerable_code_not_in_execute_path` where it is in libgssrpc or libkrb5 and nothing reaches it
(112314, 112315, 112319-112323, 118380 in GSS-RPC; 119079 and 107364 in the ASN.1 decoder as a KDC runs it;
71199, 107778, 111423 in what a ticket-accepting service checks). rpm: rpm-build is not installed (no rpmbuild),
so both CVEs are `vulnerable_code_not_present`. None of these statements has a version bound and none is marked
fixed: they hold for every release that ships these builds, 4.4.4 included, until the pin or a new base lands.

**2. Decision (maintainer, 2026-11-16): exception to the 7-day rule for golang.org/x/crypto v0.59.0.** Published
2026-11-11, 4.7 days old at the change (inside the seven-day rule until 2026-11-18, past the lane's two days).
It clears GO-2026-5932 (the unmaintained x/crypto/openpgp, reported against every x/crypto before
v0.58.1-0.20261009181718-2f1f834330b2). Caddy links no openpgp package - checked in `caddy build-info` of 4.4.3
and of the new build, which now asserts it - so the releases before 4.4.4 are not_affected
(`vulnerable_code_not_present`) and 4.4.4 is fixed. Raised like x/net: `ARG XCRYPTO_VERSION=v0.59.0`, a `go get`,
and a build-info assert. `scripts/verify-go-module.sh golang.org/x/crypto v0.59.0`:

    == golang.org/x/crypto v0.59.0
       checksum database record 71189631
       golang.org/x/crypto v0.59.0 h1:xS2jhqYbzNrpvkWP2YTDf4TJwBy3ykR03i8vFDxEc7c=
       golang.org/x/crypto v0.59.0/go.mod h1:veDyUwATGs3c+vN3VfTbzViMGXeTBk3WyhBOkn+F/4U=
       time 2026-11-11T07:23:42Z age 4.7
       origin git https://go.googlesource.com/crypto ref refs/tags/v0.59.0 hash 6c966a7517bfc4fa0f268afb1fe663013ed932a5
    no red flag

The build records the same hash (`dep golang.org/x/crypto v0.59.0 h1:xS2jhqYbzNrpvkWP2YTDf4TJwBy3ykR03i8vFDxEc7c=`).

**3. OpenTelemetry 1.47.0 for Caddy (no exception needed: published 2026-10-02, 44 days old).**
GHSA-q7gw-24fr-5p69 / CVE-2026-128085 (published 2026-11-13; AttributeValueLengthLimit bypassed by U+FFFD
runes) affects otel/sdk and otel/trace 1.46.0 and otel/sdk/log 0.22.0. The whole release set moves together so
the graph has no skew: `OTEL_VERSION=v1.47.0` for otel, trace, metric, log, sdk, sdk/metric, sdk/log, the OTLP
trace and metric exporters and the stdout trace / metric exporters; `OTEL_LOG_EXPORTERS_VERSION=v0.23.0`
(otlploggrpc, otlploghttp, stdoutlog), `OTEL_PROMETHEUS_VERSION=v0.69.0`, `OTEL_CONTRIB_VERSION=v0.72.0` (otelhttp)
- all of 2026-10-02; auto/sdk stays v1.2.1 (its latest). The build asserts the versions from `caddy build-info`
and that no go.opentelemetry.io/otel module is left on another version. deploy/Caddyfile has no `tracing`
directive and no exporter (admin off), so the SDK never records a span attribute or log record: not_affected
before 4.4.4 (`vulnerable_code_not_in_execute_path`), fixed from 4.4.4. `scripts/verify-go-module.sh`:

    == go.opentelemetry.io/otel/sdk v1.47.0
       checksum database record 66335086
       go.opentelemetry.io/otel/sdk v1.47.0 h1:zWXEr4j2lFefG87TU6Yg8a7ngfohIKFZHKp0Hf5hC6I=
       go.opentelemetry.io/otel/sdk v1.47.0/go.mod h1:VUc24kiOeoGsxG8G9ULx3fWKvB7jMhnGE8Oi607lgR0=
       time 2026-10-02T08:10:46Z age 44.7
       origin git https://github.com/open-telemetry/opentelemetry-go ref refs/tags/sdk/v1.47.0 hash 66cfc9520e205b7d450183532772401bc2b6674c
    no red flag
    == go.opentelemetry.io/otel/sdk/log v1.47.0
       checksum database record 66334645
       go.opentelemetry.io/otel/sdk/log v1.47.0 h1:W4N/ZfgpkRRnmARnqYoQ6BrWA0mrj8IzVDNLlpmUJZY=
       go.opentelemetry.io/otel/sdk/log v1.47.0/go.mod h1:Wu74Z2EmOKXi2FleSNAb0Hyau2G+r5kubSEMJw5aAMs=
       time 2026-10-02T08:10:46Z age 44.7
       origin git https://github.com/open-telemetry/opentelemetry-go ref refs/tags/sdk/log/v1.47.0 hash 66cfc9520e205b7d450183532772401bc2b6674c
    no red flag
    == go.opentelemetry.io/otel/trace v1.47.0
       checksum database record 66337033
       go.opentelemetry.io/otel/trace v1.47.0 h1:JOjX/Oci8K94QHddo+bbfya/Ai/nf6/dt9ZfrFNWSrM=
       go.opentelemetry.io/otel/trace v1.47.0/go.mod h1:jNaSLa2PZEYFG6fRjJABAu+bw4FS08uDmPg28lTghu0=
       time 2026-10-02T08:10:46Z age 44.7
       origin git https://github.com/open-telemetry/opentelemetry-go ref refs/tags/trace/v1.47.0 hash 66cfc9520e205b7d450183532772401bc2b6674c
    no red flag
    == go.opentelemetry.io/otel v1.47.0
       checksum database record 66334525
       go.opentelemetry.io/otel v1.47.0 h1:j7ALJ/zgkS7Z6aeJW09p8VC9804bC+PpeTfCD4XPnOM=
       go.opentelemetry.io/otel v1.47.0/go.mod h1:8wS9O2qfXrYrzp6hIF/HOYJJf/wIhFPhR2xLuP+iXQU=
       time 2026-10-02T08:10:46Z age 44.7
       origin git https://github.com/open-telemetry/opentelemetry-go ref refs/tags/v1.47.0 hash 66cfc9520e205b7d450183532772401bc2b6674c
    no red flag
    == go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp v0.72.0
       checksum database record 66390962
       go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp v0.72.0 h1:LxwW/9ctSCv+QkE/cLR7M91ZIkXNMqJtEMi1vCw9U8s=
       go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp v0.72.0/go.mod h1:tOsftB4SslBwwErVEPaenU2RpThXWPIU8DoJHEC4dyw=
       time 2026-10-02T16:25:28Z age 44.3
       origin git https://github.com/open-telemetry/opentelemetry-go-contrib ref refs/tags/instrumentation/net/http/otelhttp/v0.72.0 hash 0c76f6137a2ceea80984d55e3de165924d823f71
    no red flag

**Why Grype's gate did not stop on these.** Grype does report GHSA-q7gw-24fr-5p69 on the three modules, as
Medium - the gate fails on High and above with a fix, so a Medium passes by design. GO-2026-5932 it does not
report at all: it is a Go vulnerability database entry with no GHSA / CVE alias, and Grype's Go matching comes
from GitHub's advisories, while Clair also reads the Go database through OSV. That class (GO- ids without an
alias) is outside the image gate; the lock-file job's OSV-Scanner reads the same data but has no go.mod to scan,
since Caddy's module set only exists inside the build. A follow-up worth doing: export the built go.mod / go.sum
(or `caddy build-info`) from the Caddy stage and run OSV-Scanner or govulncheck on it in the Scan workflow.

## 2026-11-22 - electron@45.3.3

Reason: CVE-2026-123864, CVE-2026-123872, CVE-2026-126051, CVE-2026-123877, CVE-2026-123871 (Node.js 24.22.3 security release inside Electron 45.3.3)

- electron@45.3.3: installed 45.2.3 -> 45.3.3, 6.2 days old, publisher electron-nightly, signatures 2, provenance none, files 3 changed / 0 added / 275 removed

Checks after the install: .npmrc still min-release-age=7; lockfile: 2 entries changed, all the named packages' own, integrity = registry; npm audit: 0 vulnerabilities; npm audit signatures: ok; test-only packages reinstalled (playwright-core@1.65.1), lockfile untouched


## 2026-11-22 - krb5-libs, rpm and curl through the security lane; Node.js 26.13.1; Electron 45.3.3; go-jose v3 stays (VEX); the Dependabot round

**The base image stays; the lane pins three errata.** ubi9-minimal 9.9-1795198179 (created 2026-11-20 19:10
UTC) carries krb5-libs 1.21.1-10.el9_9.2 and rpm 4.16.1.3-43.el9_9, but it is 1.8 days old: SECURITY.md wants
base images "at least a week old", and the security lane is per package (an RPM with an RHSA), not per image -
the 9.9 base of 2026-11-13 needed the maintainer's explicit exception for exactly that reason. No exception was
asked for or taken. The same fixes are available inside policy as packages, so they go into
`SECURITY_LANE_EVRS` on the 9.9-1794467051 base, each verified with scripts/verify-rpm-update.sh now that the
UBI repositories serve them:

- krb5-libs 1.21.1-10.el9_9.2 (RHSA-2026:99715, 9.5 days old, 19 CVEs);
- rpm / rpm-libs 4.16.1.3-43.el9_9 (RHSA-2026:99593, 9.8 days old, 2 CVEs);
- curl-minimal / libcurl-minimal 7.76.1-44.el9_9.1 (RHSA-2026:100686, released 2026-11-20 08:57 UTC, 2.1 days
  old - past the lane's floor; Important, 14 CVEs of which Grype rates four High: CVE-2026-8286, 8458, 8927,
  9547). Today's database reports it, and without it the image gate fails.

The base bump is the cleaner state (it empties the list again): due once 9.9-1795198179 is a week old,
2026-11-27, after checking which of these builds it carries.

    == RHSA-2026:99715: Red Hat Security Advisory: krb5 security, bug fix, and enhancement update
       released 2026-11-12T22:53:27+00:00 severity Important cves CVE-2026-107364,CVE-2026-107708,CVE-2026-107778,CVE-2026-107884,CVE-2026-111423,CVE-2026-112314,CVE-2026-112315,CVE-2026-112316,CVE-2026-112317,CVE-2026-112318,CVE-2026
       age 9.5 days
       fixed: krb5-libs-1.21.1-10.el9_9.2: aarch64, i686, ppc64le, s390x, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1794467051@sha256:baafce2d34783a28b4a472779f304e97e00f9d35c99553bc53b068b14344d9a9: microdnf upgrade krb5-libs
       krb5-libs-1.21.1-10.el9_9.2.aarch64: signature RSA/SHA256, Wed Nov 11 08:47:52 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Mon Nov  9 18:37:26 2026, source krb5-1.21.1-10.el9_9.2.src.rpm
    no red flag

    == RHSA-2026:99593: Red Hat Security Advisory: rpm security update
       released 2026-11-12T14:37:45+00:00 severity Moderate cves CVE-2026-78367,CVE-2026-84837
       age 9.8 days
       fixed: rpm-4.16.1.3-43.el9_9: aarch64, ppc64le, s390x, src, x86_64
       fixed: rpm-libs-4.16.1.3-43.el9_9: aarch64, i686, ppc64le, s390x, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1794467051@sha256:baafce2d34783a28b4a472779f304e97e00f9d35c99553bc53b068b14344d9a9: microdnf upgrade rpm rpm-libs
       rpm-4.16.1.3-43.el9_9.aarch64: signature RSA/SHA256, Tue Nov 10 08:57:43 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Mon Nov  9 15:30:15 2026, source rpm-4.16.1.3-43.el9_9.src.rpm
       rpm-libs-4.16.1.3-43.el9_9.aarch64: signature RSA/SHA256, Tue Nov 10 08:48:37 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Mon Nov  9 15:30:15 2026, source rpm-4.16.1.3-43.el9_9.src.rpm
    no red flag

    == RHSA-2026:100686: Red Hat Security Advisory: curl security update
       released 2026-11-20T08:57:03+00:00 severity Important cves CVE-2026-11856,CVE-2026-1965,CVE-2026-3783,CVE-2026-3784,CVE-2026-5545,CVE-2026-6253,CVE-2026-6429,CVE-2026-7168,CVE-2026-8286,CVE-2026-8458,CVE-2026-8924,CVE-2026-8927
       age 2.1 days
       fixed: curl-minimal-7.76.1-44.el9_9.1: aarch64, ppc64le, s390x, x86_64
       fixed: libcurl-minimal-7.76.1-44.el9_9.1: aarch64, i686, ppc64le, s390x, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1794467051@sha256:baafce2d34783a28b4a472779f304e97e00f9d35c99553bc53b068b14344d9a9: microdnf upgrade curl-minimal libcurl-minimal
       curl-minimal-7.76.1-44.el9_9.1.x86_64: signature RSA/SHA256, Thu Nov  5 15:02:36 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Tue Nov  3 22:28:13 2026, source curl-7.76.1-44.el9_9.1.src.rpm
       libcurl-minimal-7.76.1-44.el9_9.1.x86_64: signature RSA/SHA256, Thu Nov  5 15:06:00 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Tue Nov  3 22:28:13 2026, source curl-7.76.1-44.el9_9.1.src.rpm
    no red flag

VEX: the 21 krb5 / rpm statements are not_affected before 4.4.5 and fixed from 4.4.5.

**Node.js 26.13.0 -> 26.13.1** (the security release of 2026-11-10; 12 days old, the official image
`node:26.13.1-bookworm-slim` pushed 2026-11-11 and pinned by its manifest-list digest
`sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1`, amd64 `sha256:18a166e2…`, arm64
`sha256:8261241c…`; no exception needed; this replaces Dependabot's digest-only bump of 26.13.0). It fixes 17
CVEs: http2 (CVE-2026-123863, 123865, 123866, 123874 High; 123828, 123868, 123875 Medium), tls / http
(CVE-2026-123864, 123872, 126051 High; 123867 Medium), http and the https Agent (CVE-2026-123871, 123877
Medium), the permission model (123829) and zlib (123862), with undici 8.12.4, llhttp 9.4.4 and SQLite 3.54.1.
Where Node runs here: **the runtime image does ship Node** - the UI stage's `/usr/local/bin/node` is copied
into it for the central server (jacarium-central), which listens on loopback behind Caddy; it is an HTTP/1 and
WebSocket server without TLS or HTTP/2 of its own, so the server-side http2 / tls fixes are not on its path, and
it is a client of nothing but the backend. The UI build, the scripts and the tests run Node as a build tool
(.nvmrc: CI's setup-node and local). The bookworm-slim stage's Debian packages never reach the image: only the
node binary and the built files are copied out of it. Electron's own Node is the Electron item below.

**Electron 45.2.3 -> 45.3.3** through `npm run deps:urgent` (its entry is the one above): 45.3.3 takes Node.js 24.22.3,
the same security release for the 24 line (the CVEs above), which the desktop's main process runs - its https
client talks to the home server and the update check. 6.2 days old, publisher and signatures unchanged, no red
flag. 45.3.2 (Chromium 156.0.8078.100 and upstream backports, no named CVE) is included; 45.3.4 (a leak fix)
and 45.4.1 (unnamed upstream backports, 3.3 days old) name no advisory and wait for the seven days. The
spell-check dictionaries follow (`--repin --min-age-days 2`; the asset is 7.6 days old, every file unchanged).

**go-jose v3 v3.0.5 in Caddy's build stays; VEX instead.** GHSA-4w3g-jfj2-cw2q, GHSA-mgcc-cww5-fp2q (High) and
GHSA-vvm8-gf78-28g4 have no fixed v3 release. `go mod why -m` and `go list -deps` in the Caddy stage: v3 is
linked only through go.step.sm/crypto/jose, for github.com/smallstep/certificates (Caddy's caddypki: the
internal CA and the acme_server handler). go.step.sm/crypto v0.92.0 (2026-11-05) moved to go-jose v4, but
smallstep/certificates v0.30.2 - its newest release - does not compile against it (tried: three errors in
authority/provisioner), so v3 cannot be dropped yet. deploy/Caddyfile uses files for its certificate with
auto_https off, has no `tls internal`, `pki` or `acme_server`, and the admin API is off: the authority is never
provisioned, nothing parses JOSE through v3. Three not_affected statements (vulnerable_code_not_in_execute_path)
from 4.4.4, the first release whose module set was inspected; scripts/vex.py now accepts two statements for one
vulnerability and product when they name different subcomponents (go-jose v4 fixed, v3 not reached). OSV over
the build's 160 modules reports nothing else.

**The Dependabot round (public pull requests, ported here).** Taken, all past the seven days:
- the npm group (#45): marked 18.2.0, mermaid 12.3.0, turndown 7.2.5, tailwindcss and @tailwindcss/vite 4.3.5,
  chart.js 4.6.1, electron-builder 26.18.0, eslint 10.15.0, pdfjs-dist 6.5.438, playwright-core 1.65.1, vite
  8.3.8 - installed under min-release-age=7, where the ranges resolved four of them one patch past the pull
  request's (marked, eslint, playwright-core, vite); `npm audit` and `npm audit signatures` clean;
- github/codeql-action 4.39.0 -> 4.39.3 (#42-44; released 2026-11-04, the tag's commit
  `33d7b85da1a04171e211befe2c739303b9a4c066` checked with `git ls-remote`) and actions/setup-python 7.0.0 ->
  7.1.0 (#31; 2026-10-22, `6d4fd22b20465ccc0f7354476588e8df7c9ca0e0`), pinned by SHA;
- boto3 1.43.118 with botocore 1.43.127 (#27), flask-socketio 5.7.0 (#25), lancedb 0.40.0 (#26), re-locked
  with backend/lock-requirements.sh. scripts/verify-pypi-release.py: flask-socketio no red flag; boto3 and
  botocore flag only their own version ranges (boto3's botocore floor, botocore's optional awscrt extra);
  lancedb publishes wheels only, which the verifier cannot diff (no sdist) - it is 46 days old, same author
  metadata. lancedb 0.34 -> 0.40: an index written by 0.34.0 opens, searches, takes rows and deletes under
  0.40.0 (tried with a throwaway 0.34 environment), and the RAG tests pass on it.
Not taken: #41, the digest-only bump of node:26.13.0 (superseded by 26.13.1).

**Python 3.14.11** is not released (python.org answers 404 for it on 2026-11-22), so PYTHON_VERSION stays
3.14.10. CVE-2026-119170 (3.14.10 only: hashlib's FIPS enforcement, "only users that are using OpenSSL in FIPS
mode") gets a not_affected statement for the desktop product with the component Syft reports for the Linux
installers, `pkg:generic/python@3.14.10`; .github/scripts/apply-vex.py matches a statement by id and package
whatever the product, so the weekly SBOM rescan drops the finding.

## 2026-11-30 - Electron 45.4.1 and the base image ubi9-minimal 9.9-1795198179, both through the ordinary lane; the security lane's list is empty again

Nothing here is past the seven-day rule; recorded because the Electron line and the base image are tracked here.

**Electron 45.3.3 -> 45.4.1** through the normal install (`npm install --save-exact electron@45.4.1`, .npmrc
min-release-age=7 untouched): published 2026-11-19 02:04 UTC, past the seven-day rule since 2026-11-26 02:04
UTC (11.9 days old). Over 45.3.3 it is 45.3.4 (one fix: right-clicked elements leaked after removal, #55503)
and "Backported fixes from upstream ANGLE, Chromium, Dawn, FFmpeg, PDFium and V8" (#55907, 83 cherry-picks, no
advisory named; some twenty of the patches are memory-safety fixes by their own text - use-after-free,
out-of-bounds reads). No breaking change: the type definitions gain documentation for the single-instance
lock and one read-only extension property (`dynamicId`); the runtime reports the same Chromium 156.0.8078.100
and Node 24.22.3. Publisher electron-nightly (as 45.3.3), two registry signatures, no provenance (Electron
publishes none); `npm audit signatures` ok, `npm audit` 0 vulnerabilities (all, and --omit=dev); the tarball
keeps its nine files, three changed (checksums.json, electron.d.ts, package.json). Lockfile: electron's own
entry and the root pin alone. The spell-check dictionaries follow (`--repin` at the default seven days;
docs/security/spellcheck-dictionaries.md): a new zip digest (`08f7917d…`), every file inside byte for byte
the 45.3.3 pin's. **Not 45.5.0** (Chromium 156.0.8078.109; published 2026-11-24 20:36:15 UTC): inside its seven
days until 2026-12-01 20:36:15 UTC, and no advisory puts it in the security lane - Electron's published
advisories (the four of 2026-11-30 included) are all patched by 45.1.0 or earlier.

**Base image ubi9-minimal 9.9-1794467051 -> 9.9-1795198179** (created 2026-11-20 19:11 UTC, past the
seven-day rule since 2026-11-27 19:11 UTC; manifest-list digest
`sha256:08d4c70f1baf6537a0728656cf7942d561e74a35916509d205b6519861266352`, the digest Red Hat's catalogue lists
for the tag and the one the local store holds). Over the previous base it changes six packages and nothing
else (Red Hat's catalogue, the two rpm manifests compared): krb5-libs 1.21.1-10.el9_9.2 (RHSA-2026:99715), rpm
and rpm-libs 4.16.1.3-43.el9_9 (RHSA-2026:99593), curl-minimal and libcurl-minimal 7.76.1-44.el9_9.1
(RHSA-2026:100686) - the five builds the security lane had raised past the old base on 2026-11-22 - and
systemd-libs 252-79.el9_9 -> 252-79.el9_9.1. Checked inside the image: the five by exact build with `rpm -q`,
each signed by Red Hat's release key (199e2f91fd431d51), 107 packages. `SECURITY_LANE_EVRS` is therefore empty
again; the five builds stay asserted by exact build at build time (`LANE_BASE_EVRS`: `rpm -q`, nothing
installed), next to the `UTIL_LINUX_MIN` floor. **Not 9.9-1796072640** (created 2026-11-30 21:43 UTC, an hour
old when checked): it adds sqlite-libs 3.34.1-12.el9_9 over this one; past the seven-day rule on 2026-12-07
21:43 UTC. Red Hat's security data names no RHEL 9 erratum for the sqlite CVEs reported against the image yet
(CVE-2026-119586 / 119379 / 119373: "Affected", no fix listed on 2026-11-30), so nothing puts that sqlite build
in the security lane today.

**Rechecked, nothing to take:** Python 3.14.11 is not released (python.org and actions/python-versions both
end at 3.14.10); Node.js 26.13.1 (2026-11-10) is the newest 26.x; Go 1.27.4 the newest 1.27; Caddy 2.11.9 the
newest release; OSV over backend/requirements.lock (112 packages): no finding; `npm audit`: 0 vulnerabilities.


## 2026-12-01 - base image ubi9-minimal 9.9-1796072640 under the maintainer's explicit exception to the seven-day rule, for sqlite (RHSA-2026:104830)

**Base image 9.9-1795198179 -> 9.9-1796072640** (created 2026-11-30 21:43 UTC, a few hours old at the change;
manifest-list digest `sha256:6b3eee1cd23c2a045648e963546a733110a5d53f190bce03157eff172d633892`, amd64
`sha256:2b68f424ef1766718f30b35a6b12e12b258a12b003eb6798f931bec8620a70eb`, arm64
`sha256:93e9f6b2286cb214bbc381ca84d6ecbef43f23de9801be3417e0ff2840cac397`). The maintainer's explicit
exception to the seven-day rule, 2026-12-01, to carry **sqlite-libs 3.34.1-12.el9_9** (RHSA-2026:104830 of
2026-11-30: CVE-2026-119586, CVE-2026-119379, CVE-2026-119373, all Important, among the nine its changelog
names) in 4.5.3. The security lane was tried first (the maintainer's exception to its two-day floor): the
x86_64 UBI repositories served the build on 2026-12-01, the aarch64 ones did not ("No package matches"), so
the lane could not raise it on both architectures and the base that carries it was taken instead. Checked in
both architecture variants: 109 packages, every one signed by Red Hat's release key (199e2f91fd431d51);
against 9.9-1795198179 the package list differs in sqlite-libs alone (3.34.1-11.el9_8 -> 3.34.1-12.el9_9),
nothing added or removed. `SECURITY_LANE_EVRS` stays empty; `LANE_BASE_EVRS` asserts the sqlite build next to
the krb5, rpm and curl ones. vex/decisions.yaml: the three CVEs fixed from 4.5.3; the not_affected statement
for CVE-2026-119586 covers the releases before it.


## 2026-12-01 - Electron 45.5.0 through the ordinary lane (Chromium 156.0.8078.109)

Nothing here is past the seven-day rule; recorded because the Electron line is tracked here.

**Electron 45.4.1 -> 45.5.0** through the normal install (`npm install --save-exact electron@45.5.0`, .npmrc
min-release-age=7 untouched): published 2026-11-24 20:36:15 UTC, past the seven-day rule since 2026-12-01
20:36:15 UTC and installed at 20:47 UTC (an attempt at 14:06 UTC the same day was refused by npm, ETARGET, and
left alone). Over 45.4.1: Chromium 156.0.8078.100 -> 156.0.8078.109 (#55883; 103 commits upstream, no advisory
named; some are memory-safety fixes by their own titles - a use-after-free in MediaPermissionDispatcher and one
in WidgetInputHandlerImpl::DispatchEvent, mDNS response parsing bounded by the datagram length, re-entrancy in
P2PSocketManager and in CommitNavigation); four fixes (a renderer crash in `AudioParam.cancelAndHoldAtTime()`,
#55921; a renderer crash with `webFrame.setSpellCheckProvider`, #56031; `dialog.showMessageBox()` omitting
`response` with an aborted `signal`, #55967; the `prefers-contrast` media query ignoring the system's
setting, #55986); one addition (`prefersAnimatedImagesStartPaused` in
`systemPreferences.getAnimationSettings()`, #56021). No breaking change: of these the app uses
`dialog.showMessageBox` alone, without a signal. The runtime reports Chromium 156.0.8078.109 and Node 24.22.3
(read from the installed binary; Node unchanged). Publisher electron-nightly (as 45.4.1), two registry
signatures, no provenance (Electron publishes none); `npm audit signatures` ok (837 packages); the tarball
keeps its nine files, three changed (checksums.json, electron.d.ts - the new property alone - and
package.json). Lockfile: electron's own entry and the root pin alone. The spell-check dictionaries follow
(`--repin` at the default seven days; docs/security/spellcheck-dictionaries.md): a new zip digest
(`5b7c058d…`), every file inside byte for byte the 45.4.1 pin's. 45.5.0 is the newest 45.x (npm's `45-x-y`
and `latest`). No advisory puts it in the security lane: Electron's published advisories are all patched by
45.1.0 or earlier.

**Not part of this change:** `npm audit` reports advisories published on 2026-12-01 against packages this
change does not touch - cross-spawn 7.0.6 (GHSA-ghv9-86vm-4v8m, critical, command injection on Windows when
spawning batch files; fixed in 7.1.0), minimatch 11.0.3 (GHSA-cf2h-pxjq-68xw, high; GHSA-c859-jr93-m5j4 and
GHSA-hqmv-qgp3-jx75; fixed in 11.0.8) and ws 8.21.0 (GHSA-37g9-w4hg-h9qr, high; fixed in 8.23.0) - 12 findings
with the development dependencies, 3 without (ws under socket.io-client). They are the same on main and wait
for their own decision under the security lane.


## 2026-12-01 - minimatch 11.0.8, ws 8.23.0, engine.io 6.6.13: the advisories of 2026-12-01, through the ordinary lane

Nothing here is past the seven-day rule (every version below is at least eight days old and came in under
`.npmrc`'s min-release-age=7, untouched in both trees); recorded because the minimatch override is the security
lane's of 2026-11-03 and because each closes an advisory `npm audit` began to report on 2026-12-01.

**minimatch 11.0.3 -> 11.0.8** (dev only: ESLint, @eslint/config-array, electron-builder's app-builder-lib and
@electron/universal). GHSA-cf2h-pxjq-68xw (high; quadratic compile time for long wildcard patterns, 11.0.0 to
11.0.6), GHSA-c859-jr93-m5j4 (medium; `minimatch.escape()`, 7.4.0 to 11.0.7) and GHSA-hqmv-qgp3-jx75 (medium; the
global pattern cache, 11.0.3 to 11.0.7), all published 2026-12-01 about 18:00 UTC, all fixed by 11.0.8. Published
2026-11-11 09:50 UTC (20 days old) by GitHub Actions through npm Trusted Publishing with a SLSA v1 provenance
attestation (11.0.3 was pushed by `isaacs` himself, without one). The override keeps its targeted key and an
exact value: `"minimatch@>=9.0.0": "11.0.8"`; the 3.1.5 and 5.1.9 copies glob 7, dir-compare and filelist read
stay. With it comes its dependency `@isaacs/nonrecursive-glob-match` 1.0.3 -> 1.1.0 (2026-11-05, 26 days old,
publisher `isaacs` as before, no dependencies), which 11.0.8 asks for (`^1.1.0`); its `engines` drops Node 18.
Not 11.0.9 (2026-11-16, also past seven days): no advisory names it, and the override stays on the version an
advisory asks for.

**ws 8.21.0 -> 8.23.0 in the root** (GHSA-37g9-w4hg-h9qr, high, published 2026-12-01 18:12 UTC: memory
exhaustion through unbounded automatic pong responses; 8.0.0 to 8.22.x). Published 2026-11-12 21:39 UTC (19
days old) by `lpinca`, as 8.21.0; no provenance before or after; no dependencies. socket.io-client 4.8.4 is the
newest release and engine.io-client's newest (6.6.8, 2026-11-10) still asks for `ws ~8.21.0`, so no update of a
parent brings the fix: the override is scoped to that parent, `"engine.io-client": { "ws": "^8.23.0" }` (the
range engine.io 6.6.13 and socket.io-adapter 2.5.9 themselves moved to; under min-release-age=7 it resolves to
8.23.0 - 8.23.1 is four days old). To be removed when engine.io-client asks for a fixed ws itself. Where ws
runs: nowhere in the app - src/utils/cloudWebSocket.js and src/hooks/useSSHSession.js are renderer code, and
Vite bundles engine.io-client's browser transports (the platform's WebSocket); ws is the Node transport, in the
packaged node_modules because socket.io-client is a dependency. The tests that drive jacarium-central from Node
use it.

**jacarium-central: engine.io 6.6.11 -> 6.6.13, socket.io-adapter 2.5.8 -> 2.5.9, ws 8.21.3 -> 8.23.0**, with
`npm update engine.io socket.io-adapter ws` (no override, package.json unchanged; socket.io stays 4.8.4, the
newest). GHSA-v775-f652-7rv6 (high, published 2026-12-01 02:56 UTC: a denial of service through an unhandled
upgrade error; fixed in engine.io 6.6.12) and GHSA-37g9-w4hg-h9qr (ws, above) - here ws is the server's own
WebSocket transport, so both are in shipped code (the container image). engine.io 6.6.13: 2026-11-23 11:54 UTC
(8 days old); socket.io-adapter 2.5.9: 2026-11-23 12:09 UTC (8 days old); both published by GitHub Actions
through Trusted Publishing with SLSA v1 provenance, as the versions they replace. **6.6.13 and not 6.6.12**
(2026-11-19): 6.6.12 fixes the engine.io advisory but still pins `ws ~8.21.0`; 6.6.13 is the release that asks
for `ws ^8.23.0`, and it is what the range resolves to under the seven-day rule. Lockfile: those three entries
alone.

After: `npm audit --omit=dev` 0 vulnerabilities in the root and `npm audit` 0 (all, and --omit=dev) in
jacarium-central; `npm audit signatures` ok in both. The root's whole tree keeps one finding until the next
entry: cross-spawn (GHSA-ghv9-86vm-4v8m). tests/npm-audit-clean.test.mjs pins the override's new value and
gains lock guards for ws (8.23.0 or later in both locks) and engine.io (6.6.12 or later).


## 2026-12-01 - cross-spawn@7.1.0 through the security lane (GHSA-ghv9-86vm-4v8m); 7.1.2 is the maintainer's decision

Reason: GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh

- cross-spawn@7.1.0: installed 7.0.6 -> 7.1.0, 3.1 days old, publisher satazor, signatures 2, provenance none, files 5 changed / 0 added / 0 removed

Checks after the install: .npmrc still min-release-age=7; lockfile: 1 entry changed, all the named packages' own, integrity = registry; npm audit: 0 vulnerabilities; npm audit signatures: ok; test-only packages reinstalled (playwright-core@1.65.1), lockfile untouched

**Why the lane.** GHSA-ghv9-86vm-4v8m (CVE-2026-137199; critical in GitHub's database, published there 2026-12-01
02:58 UTC; the project's own advisory of 2026-11-28 rates it high): command injection on Windows when
cross-spawn runs a batch file through cmd.exe - arguments could break out of their quotes for every batch file
outside `node_modules/.bin`. 7.1.0 also fixes GHSA-m6qr-m48x-3xhh (medium: backslashes before a double quote
split arguments, since 7.0.4). Dev only here: ESLint, electron-builder's builder-util and @electron/rebuild's
@malept/cross-spawn-promise are the three users (`npm ls --omit=dev cross-spawn` is empty), and every one of
them asks for `^7.0.x`, so the override is the plain key at the exact version, `"cross-spawn": "7.1.0"`: one
copy in the tree. `npm run deps:urgent -- cross-spawn@7.1.0 --reason "GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh"`,
no red flag, no `--force`.

**The package.** Published 2026-11-28 18:48 UTC by `satazor`, the account that published 7.0.6 on 2024-11-18;
registry signatures present; no provenance before or after; the dependencies unchanged (path-key,
shebang-command, which); no install script. The release tag, the release notes and the repository advisory on
github.com/moxystudio/node-cross-spawn are the same author's. After two years without a release the account
published nine versions in eleven hours (7.1.0, 6.0.7, 6.0.8, 7.1.1, 7.1.2, 6.0.9, 6.0.10, 8.0.0), which is
why the diff below was read line by line and not only scanned.

**The diff, 7.0.6 -> 7.1.0** (five files; README.md apart): `lib/parse.js` - on Windows a command that resolves
to a `.bat` / `.cmd` (after trailing dots and spaces are stripped, as Windows does) gets the batch escaping
instead of the `node_modules/.bin` special case, double quotes are removed from the command name, and cmd.exe
is started with `/d /e:on /v:off /s /c`; `lib/util/escape.js` - a linear loop replaces the two backtracking
regular expressions, `%` is neutralised as `%%cd:~,%`, a CR or LF in a command or argument throws a TypeError,
and `batchCommand` / `batchArgument` are added; `lib/util/readShebang.js` - the file descriptor is closed in a
`finally`; `package.json` - the version, the test tooling (devDependencies, jest and lint-staged
configuration), `files` excluding the tests. No new require, no network, file write, eval or exec, no new
`process.env` read (`comspec` was there), nothing outside the Windows branch but the descriptor fix. On macOS
and Linux `parseNonShell` returns before any of it.

**Not taken, and why it is the maintainer's decision: 7.1.1 and 7.1.2.** 7.1.1 (2026-11-28 23:09 UTC) fixes a
second injection in the same code, GHSA-w3gc-668g-rf8f (CVE-2026-137197, high in the project's advisory; not in
GitHub's reviewed database on 2026-12-01, so `npm audit` does not report it yet): 7.1.0 escapes for a batch
file only when it recognises one, and a command written with double quotes or a space could reach a batch file
unrecognised. 7.1.2 (2026-11-29 03:57 UTC, 2.7 days old - inside the lane's two days) fixes a regression of
7.1.0: a batch file found through PATH by its name saw the current directory in `%~dp0` (upstream #203, Gradle's
wrapper; `npm.cmd` locates its own files the same way), which matters to the Windows build, where builder-util
spawns through cross-spawn. The lane's dry run for 7.1.2 stops on one red flag: its package.json gains
`"prepare": "husky"` (7.1.1 and 7.1.2; 7.1.0 has none). npm runs `prepare` in the author's checkout and for git
dependencies, not for a registry install, husky is a devDependency that is not installed here, and install
scripts are blocked in this tree besides - but a new install script is outside what the lane admits on its own,
and passing it is `--force`. The 7.0.6 -> 7.1.2 code was read as well: 7.1.0's changes plus always-quoted
command names, the batch file run by its resolved path, and `lib/util/resolveCommand.js` reading the child's
PATHEXT; nothing beyond the fix there either. So 7.1.0 closes what `npm audit` reports and stands alone in its
commit; moving the override to 7.1.2 (`npm run deps:urgent -- cross-spawn@7.1.2 --reason "GHSA-w3gc-668g-rf8f"
--force`, or the ordinary lane from 2026-12-06 03:57 UTC) is open, and until then the Windows build runs on a
version with a known regression for batch files found through PATH.


## 2026-12-01 - cross-spawn@7.1.2 through the security lane with `--force` (the maintainer's approval, for the `prepare` flag alone)

Reason: GHSA-w3gc-668g-rf8f (7.1.1), Windows regression from 7.1.0 (upstream #203)

- cross-spawn@7.1.2: installed 7.1.0 -> 7.1.2, 2.7 days old, publisher satazor, signatures 1, provenance none, files 5 changed / 0 added / 0 removed; FLAGS: cross-spawn@7.1.2: new or changed install script (prepare: + "husky")

Checks after the install: .npmrc still min-release-age=7; lockfile: 1 entry changed, all the named packages' own, integrity = registry; npm audit: 0 vulnerabilities; npm audit signatures: ok; test-only packages reinstalled (playwright-core@1.65.1), lockfile untouched

**The force.** The lane's one red flag is the new `"prepare": "husky"` in cross-spawn's package.json (7.1.1 and
7.1.2; 7.1.0 has none); the dry run showed that flag and no other, so `--force` passed nothing else: the age (2.7
days, over the lane's two), the publisher (`satazor`, as 7.1.0 and 7.0.6), the registry signature, the
dependencies (unchanged) and the lockfile check went through as they stand. The maintainer approved the force
for this flag on 2026-12-02 (local date; the install ran 2026-12-01 21:38 UTC) - the approval reached this
change as the coordinating session's instruction, the entry of the same day above having put the decision to
the maintainer. Why the flag is inert here:

- npm runs a dependency's `prepare` in the author's own checkout and for git dependencies, not for a tarball
  from the registry;
- husky is cross-spawn's devDependency and is not installed: no `node_modules/husky`, no `husky` entry in
  package-lock.json, no `.husky` directory in the repository or in the package, `core.hooksPath` unset;
- install scripts are blocked in this tree all the same (npm's allowScripts): after a clean `npm ci` the
  blocked list is the three packages it was before (electron-winstaller, esbuild, fsevents), and cross-spawn's
  lock entry carries no `hasInstallScript`;
- the tarball has the files it had (index.js, lib/enoent.js, lib/parse.js, lib/util/escape.js, readShebang.js,
  resolveCommand.js, LICENSE, README.md, package.json).

**Why 7.1.2.** 7.1.1 fixes GHSA-w3gc-668g-rf8f (CVE-2026-137197, high in the project's advisory; not yet in
GitHub's reviewed database, so `npm audit` was silent about it): 7.1.0 escaped for a batch file only when it
recognised one, and a command written with double quotes or a space could reach one unrecognised. 7.1.2 fixes
7.1.0's regression for batch files found through PATH, which saw the current directory in `%~dp0` (upstream
#203) - the Windows build spawns through cross-spawn (builder-util).

**The diff, read in full** (7.0.6 -> 7.1.2 on 2026-12-01 before 7.1.0 was taken, and 7.1.0 -> 7.1.2 again for
this install; README.md apart): `lib/parse.js` - double quotes are removed from the command name, a batch file
is run by its resolved path (normalised) and recognised also when cmd.exe would find it after stripping
trailing dots and spaces; `lib/util/escape.js` - a command run through cmd.exe is always quoted (so `spawn('npm
install')` is ENOENT on Windows, as elsewhere: the arguments go in `args`); `lib/util/resolveCommand.js` - the
lookup uses the child environment's PATHEXT; `package.json` - the version and the `prepare` script. No new
require, no network, file write, eval or exec, no new dependency. The three users here (ESLint, builder-util,
@malept/cross-spawn-promise) pass the program and its arguments separately. Nothing of it runs on macOS or
Linux, where `parseNonShell` returns first; the Windows behaviour is not exercised by any test that runs here.

The override is the exact version, `"cross-spawn": "7.1.2"`; lockfile: cross-spawn's entry alone.
tests/npm-audit-clean.test.mjs guards it (7.1.1 or later, dev only, no husky in the lock).

**Not part of this change:** `npm audit` reports tar 7.5.23 since 2026-12-01 (GHSA-25mm-r35j-6hgm, high,
published 19:27 UTC: `UnpackSync` never completes after a failing entry; tar 7.5.22 up to 8.0.0, fixed in
8.0.0 - a major). Dev only (electron-builder's app-builder-lib and node-gyp under @electron/rebuild; `npm audit
--omit=dev` is 0), the same on main before this change, and seen by `npm audit` before and after the install
(the lane script's own audit line above answered 0 in between). tests/npm-audit-clean.test.mjs fails on it
until it is decided.


## 2026-12-01 - tar (GHSA-25mm-r35j-6hgm): nothing taken; tar 8 fails the lane and breaks node-gyp, the decision is the maintainer's

`npm audit` reports tar 7.5.23 since 2026-12-01 19:27 UTC (GHSA-25mm-r35j-6hgm, CVE-2026-140252, high in GitHub's
database, medium in the project's own advisory; 7.5.22 up to 8.0.0, fixed in 8.0.0): the stream of a synchronous
extraction (`tar.x({ sync: true })` without `file`, or `new UnpackSync()`) never ends after an entry fails.
Dev only: `app-builder-lib` 26.18.0 (`^7.5.7`) and `node-gyp` 12.4.0 (`^7.5.4`, under @electron/rebuild) share
the one copy; `npm audit --omit=dev` is 0 and jacarium-central has no tar. tests/npm-audit-clean.test.mjs fails
on it (nothing high or critical anywhere in the tree). Checked at 21:40 UTC; nothing was installed and no file
but this one changed.

**The versions.** tar 8.0 is a new API ("Migration from version 7"), published 2026-11-28 03:49 UTC, with
8.0.1 and 8.0.2 the same day (8.0.2 at 06:01 UTC, 3.7 days old), 8.0.3 on 2026-11-30 06:33 UTC (1.6 days: under
the lane's two days until 2026-12-02 06:33 UTC) and 8.0.4 on 2026-11-30 17:41 UTC (1.2 days: until 2026-12-02
17:41 UTC). All by GitHub Actions through Trusted Publishing with SLSA v1 provenance from
github.com/isaacs/node-tar's release.yml, as 7.5.23. No 7.x release carries the fix (7.5.24, 2026-11-26, is in
the advisory's range), and the newest node-gyp (13.1.0) and app-builder-lib (26.18.0) still ask for `^7.5`.

**The lane does not pass without `--force`.** `npm run deps:urgent -- tar@8.0.2 --reason GHSA-25mm-r35j-6hgm
--dry-run`: the publisher, the signature, the provenance and the age are in order; 12 red flags - the five
dependencies are gone (@isaacs/fs-minipass, chownr, minipass, minizlib, yallist: 8.0 has none) and the new
`dist/*/server/index*.js` bundles use fs and `process.env`. 156 files changed, 132 added, 48 removed: a rewrite,
not a fix that can be read as a diff. 8.0.0 and 8.0.1 are the same rewrite. `engines` moves from Node 18 to 22
(the builds here run Node 26.13.1, .nvmrc).

**tar 8 against the two callers** (their code read, and their call shapes run against the installed 7.5.23 and
against 8.0.2 unpacked from the registry tarball into a scratch directory, integrity equal to the registry's,
not installed):

- app-builder-lib `targets/archive.js`: `create({ file, portable, cwd, prefix }, [dir])` - works on 8.0.2 (only
  the `tar.*` targets reach it; ours are dmg, zip, AppImage, deb, nsis and portable);
- app-builder-lib `util/electronGet.js`: `extract({ file, cwd, strip: 1 })` - works on 8.0.2, same files out;
- node-gyp `lib/install.js`, a local tarball: `extract({ file, strip: 1, filter, onwarn, cwd })` - works;
- node-gyp `lib/install.js`, the download: `pipeline(res.body, new ShaSum(...), tar.extract({ strip: 1, cwd,
  filter, onwarn }))` - **broken on 8.0.2, silently**: 8.0 removed the Node.js streams, `extract()` without
  `file` returns a promise, the pipeline settles without an error and nothing is extracted (7.5.23: a stream,
  every file out). That is how node-gyp fetches the Node / Electron headers for a native rebuild.

No native module is in the production tree (no `binding.gyp`, nothing node-gyp builds), so @electron/rebuild has
nothing to rebuild and node-gyp does not run in our build today; with tar 8 it would fail the day one is added.
No packaging run was made with tar 8: installing it needs the force.

**Is the advisory's code reached?** No. None of the three files that require tar passes `sync`, constructs
`UnpackSync` or calls `tar.x`: every call is the asynchronous API, two of them file-based. The archives are the
ones electron-builder and node-gyp download themselves (Electron and tool archives, the headers), not user
input.

**What else is coming.** github.com/isaacs/node-tar published some thirty advisories of its own on 2026-11-28
(low and medium: symlink containment on extraction, PAX header handling, memory and CPU exhaustion), most with
`< 8.0.0` as the range and 8.0.0 as the only fix; GHSA-25mm-r35j-6hgm is the first of them in GitHub's reviewed
database, where its severity became high. Two are fixed after 8.0.2: GHSA-qm2x-gh7j-rqqf (low, 8.0.3) and
GHSA-5mp5-f8vr-fwgg (low, 8.0.4). So an older 7.x is no answer either - 7.5.21 (2026-07-21) is outside this
advisory's range and no reviewed advisory names it today, but most of the thirty cover it - and whatever is
decided for this id will be asked again for the others as they are reviewed.

**The options, none taken here:**

1. An exception in the gate for tar while it is dev-only and its callers stay on the asynchronous API: a
   `not_affected` decision in vex/decisions.yaml (vulnerable code not in the execute path) and a change to
   tests/npm-audit-clean.test.mjs, whose rule today fails a high finding in a dev-only package whatever the VEX
   says (the VEX mark is printed, not applied). Keeps the tree as it is; needs the rule changed, and a guard
   that the callers still do not use `sync`.
2. tar 8.0.4 through the lane with `--force` (from 2026-12-02 17:41 UTC for the two days; the rewrite's red
   flags are the force), as an override for both parents: `npm audit` 0 and the other advisories closed with
   it, app-builder-lib's calls work, node-gyp's header download is broken until node-gyp supports tar 8.
   Needs a packaging run on all three platforms first.
3. tar 8 under app-builder-lib alone and 7.x left under node-gyp: the audit still names node-gyp's copy, so it
   needs option 1 as well.
4. Wait for node-gyp and electron-builder to move to tar 8, with option 1 until then.


## 2026-12-02 - tar (GHSA-25mm-r35j-6hgm): the documented exception, the maintainer's decision; nothing installed

The maintainer chose option 1 of the entry above on 2026-12-02: tar stays 7.5.23, the advisory gets a
`not_affected` decision, and the audit gate lets it pass under conditions it checks itself. No dependency or
lock file changed; `npm audit` keeps reporting the finding (1 high, dev only; `--omit=dev` 0).

**The decision** (vex/decisions.yaml): GHSA-25mm-r35j-6hgm / CVE-2026-140252, `not_affected`,
`vulnerable_code_not_in_execute_path`, component `pkg:npm/tar@7.5.23`, releases from 4.5.3, decided by the
maintainer on 2026-12-02. vex/jacarium-4.5.3.openvex.json is regenerated with it (62 statements); the documents
of the releases already published are not rewritten (4.5.2's still equals a fresh generation, which the build
workflow compares), so the lock-file scan on GitHub keeps naming tar until the version in package.json is 4.5.3.

**The gate** (tests/npm-audit-clean.test.mjs, tests/helpers/audit-exceptions.mjs). A High or Critical finding
passes only when all three hold, and is printed as `EXCEPTED` with its decision and the files the guard read:

1. it is dev-only - the `--omit=dev` audit does not name it. A finding in the shipped tree is never excepted,
   decision or not;
2. vex/decisions.yaml has a `not_affected` decision for that exact advisory id (or an alias) whose `components`
   name the package at every installed version (`pkg:npm/tar@7.5.23`): another advisory, another package or
   another version fails as before;
3. the package's code guard passes. For tar it reads the installed code: the only files under node_modules that
   load tar are the three reviewed ones (app-builder-lib's `out/targets/archive.js` and
   `out/util/electronGet.js`, node-gyp's `lib/install.js`), they load it as a plain `require('tar')` binding and
   use `extract` and `create` alone, nothing passes `sync: true`, names `UnpackSync` or a `*Sync` command, and
   every `extract()` has a `file` option - node-gyp's one piped download inside `pipeline()` aside.

Anything else fails exactly as before; npm's totals are no longer zero while an exception stands, so the gate
checks instead that every High / Critical entry of the report leads only to excepted advisories. The test proves
the refusals offline: a dev finding without a decision, a decision without a guard, a failing guard, another
version, another advisory of the same package, an `affected` decision and a shipped finding with a decision all
fail; a synthetic caller with `sync: true`, `UnpackSync`, `tar.x(`, a second file-less `extract()`, a new file
that requires or imports tar, or no caller at all turns the guard red. So an electron-builder or node-gyp
release that starts using the synchronous path, or a new tool that brings its own use of tar, fails the gate
until it is read.

**Adding one of the tar advisories still to come** (some thirty are published by the project, most with 8.0.0
as the only fix): a new decision block in vex/decisions.yaml - the id as `npm audit` prints it, its aliases,
`status: not_affected`, the justification, `components: [pkg:npm/tar@<the installed version>]`, the impact
written for that advisory, `decided_by` and `decided_on` - then `npm run vex -- --version <next release>` with
`--now` set to the committed document's timestamp. No code changes, provided the guard's checks are also the
reason that advisory does not apply. Most of the others are about what a hostile archive does on extraction
(links, PAX headers, memory); for those the reason is the origin of the archives (downloaded by the tools
themselves, not user input), which the guard does not check and the impact statement has to argue - if the
reason needs something the guard does not look at, extend the guard first. Each is the maintainer's decision,
like this one; a finding in the shipped tree cannot be decided this way at all.

**To be removed.** The exception is a stopgap for a dependency that cannot be updated yet. When app-builder-lib
(electron-builder) and node-gyp accept tar 8 - re-check with every electron-builder or node-gyp update: their
`dependencies.tar`, and node-gyp's `lib/install.js` no longer piping into `tar.extract()` - move the tree to a
fixed tar, then delete the tar decision(s), `GUARDS.tar` and `TAR_CALLERS`, and the 4.5.3-onward statements go
with them. The guard says so itself if tar's callers disappear ("remove the decision and this guard"). A tar
7.x other than 7.5.23 in the lock (7.5.24 is in the advisory's range too) fails the gate until the decision's
components are extended, after the callers are read again.


## 2026-12-02 - tar: the seventeen follow-up advisories, each decided on its own code path; the guard now checks where the archives come from

The node-tar advisories announced in the entry of 2026-12-01 reached GitHub's reviewed database on 2026-12-02
(00:50 to 01:45 UTC): `npm audit` names seventeen more for tar 7.5.23, sixteen high and one moderate (the project
itself rates them medium), all dev only (`--omit=dev` 0). Under the maintainer's standing decision of 2026-12-02
- the documented exception for dev-only tar findings until electron-builder and node-gyp accept tar 8 - each
got its own analysis and its own decision in vex/decisions.yaml. Nothing was installed; tar stays 7.5.23.

**What tar is given in a build** (read in app-builder-lib 26.18.0, dmg-builder 26.18.0, @electron/get 5.0.0,
@electron/rebuild 4.2.1, node-gyp 12.4.0):

- app-builder-lib calls `tar.extract()` in one function, `extractArchive()`, called from one place,
  `downloadAndExtract()`, on the archive it has just fetched or taken from its archive cache. Electron itself is
  a zip and goes another way; tar sees electron-builder's own toolset archives (`*.tar.gz`: dmgbuild, 7zip,
  icons, the AppImage and Linux tools, the NSIS bundle; `*.tar.xz` / `.tar.7z` after 7za). Every one of those
  downloads passes `checksums`: sha256 values written in electron-builder's source, which package-lock.json
  pins by integrity. @electron/get checks the file against them before it returns it (`validateArtifact`), a
  cached archive is checked again, and a checksum in another format is checked by `verifyDownloadedArchive`
  before the extraction. So the bytes tar parses are the bytes electron-builder's authors hashed: a mirror
  (`ELECTRON_BUILDER_BINARIES_MIRROR` and its variants) changes the URL, not the checksum.
- The routes without a pinned checksum exist and are not taken here: `build.electronDownload` (a configured
  Electron source; `isVerifyChecksum: false` switches the check off), `nsis.customNsisBinary` /
  `customNsisResources` (the checksum is the configuration's own), and the Proton / libui frameworks, whose
  Node.js download takes its checksum from the server it downloads from. package.json sets none of them.
- `tar.create()` runs for `tar.*` targets only; ours are dmg, zip, AppImage, deb, nsis and portable.
- **node-gyp's checksum is no argument, and is not used as one.** `lib/install.js` hashes the headers tarball
  while it is being extracted and compares the hash afterwards, against a SHASUMS256.txt from the same server:
  a crafted tarball would be parsed before anything is compared. What holds is that node-gyp does not run:
  @electron/rebuild calls it for modules that have a `binding.gyp`, nothing in the packaged tree has one, and
  the configuration sets neither `nodeGypRebuild` nor `buildDependenciesFromSource`.

**The guard checks exactly that, on every run** (tests/helpers/audit-exceptions.mjs, `tarProvenanceGuard`, next
to the caller guard of the first entry; a tar decision needs both): the five versions above are the installed
ones; `tar.extract()` only inside `extractArchive()`, that called once, inside `downloadAndExtract()`, after the
verification and the cache check; checksums switched off only in the one reviewed expression; @electron/get
still validating; every `downloadBuilderToolset()` and `getBinFromUrl()` call in node_modules passing a
checksum; no custom-location download outside the NSIS options; package.json without `electronDownload`, custom
NSIS archives, another framework, `nodeGypRebuild`, `buildDependenciesFromSource` or a `tar.*` target; no
`binding.gyp` (or `gypfile`) in any package the lock does not mark dev, nor in the project; `engines.node` at
22.15 or later. The test takes each of these away in a copy of the installed code and sees the guard fail
(fifteen cases). An update of electron-builder or node-gyp therefore turns the gate red until the download
code is read again and `TAR_REVIEWED_VERSIONS` is moved - meant so.

**The advisories.** "Crafted archive" = an archive whose bytes an attacker chose. Reachable = can that happen
in our build.

| id | code path | precondition | reachable? | decision |
|---|---|---|---|---|
| GHSA-mhqm-9wj8-w7r4 | extract: symlink target check is lexical (`s1 -> .`, `s2 -> s1/../x`) | crafted archive with symlinks; a consumer that follows the link | no: pinned-checksum toolset archives only | not_affected, cannot be controlled by adversary |
| GHSA-jmj2-9c5q-vw73 | extract: linkpath checked against the wrong base for an entry `x/.` (7.5.5+) | crafted archive | no, as above | not_affected, as above |
| GHSA-hqgx-p3r3-2cfg | extract on POSIX: backslash in a symlink target | crafted archive; consumer reads through the link | no, as above | not_affected, as above |
| GHSA-gvrf-jx37-rjv5 | extract: `..` after an in-archive symlink | crafted archive | no, as above | not_affected, as above |
| GHSA-6wwr-g865-f46r | extract: nested symlink target (7.5.22+) | crafted archive | no, as above | not_affected, as above |
| GHSA-4pf9-5fpx-xmr6 | extract: chain of in-archive symlinks (7.5.5+) | crafted archive | no, as above | not_affected, as above |
| GHSA-3wwj-8j6r-q339 | extract: link through another link, then `..` (7.5.5+) | crafted archive | no, as above | not_affected, as above |
| GHSA-98v3-7xjr-fg83 | async extract: path reservations deadlock when a linkpath is an ancestor of its path (7.5.22+) | crafted archive (a hang) | no, as above | not_affected, as above |
| GHSA-wpwg-r92p-fjjh | names: a NUL followed by a line terminator survives | crafted archive (a crash, or a name differential) | no, as above | not_affected, as above |
| GHSA-rgjp-p5j7-w36x | PAX records split at newlines, not by length (7.5.0+) | crafted archive, or a file name with a newline in archived material | no: archives as above; `create()` not reached | not_affected, as above |
| GHSA-qv2w-fc3h-pm27 | parser: PAX size applied to meta entries (framing differs from other tools) | crafted archive, plus an inspection step with another tool | no: archives as above; nothing inspects with one tool and extracts with another | not_affected, as above |
| GHSA-p96f-8xj2-g85p (moderate) | parser: consecutive PAX headers hide an entry | crafted archive | no, as above (a dev-only moderate does not fail the gate; decided for the scanners) | not_affected, as above |
| GHSA-mpg7-vg3p-wc3m | PAX: a newline in a value forges records (path) | crafted archive, or attacker-chosen file names in archived material | no: archives as above; `create()` not reached | not_affected, as above |
| GHSA-ffhw-4r4q-5cwv | `tar.Parser` / `tar.list()`: a global PAX linkpath on every entry | a consumer of Parser / list that trusts `entry.linkpath`; `extract()` is not affected | no: neither caller uses Parser or list (the caller guard allows extract and create alone) | not_affected, not in execute path |
| GHSA-7c32-79xj-j3jp | async extract: unbounded path-reservation bookkeeping (fixed in 8.0.2) | crafted archive (memory / CPU) | no, pinned-checksum archives | not_affected, cannot be controlled by adversary |
| GHSA-72fp-85cc-g945 | compression sniffing constructs a zstd decompressor (7.5.22+) | a Node.js without zstd in zlib (before 22.15 / 23.8) and a file starting with the zstd magic | no: the builds run Node.js 26 (engines >=24, checked); archives as above | not_affected, not in execute path |
| GHSA-ph3c-p786-j4rp | PAX `size=Infinity` accepted (entries lost; re-packing throws) | crafted archive | no, as above; nothing re-packs | not_affected, cannot be controlled by adversary - **fixed in tar 7.5.24** |

None was left undecided. Two remarks the table does not carry:

- **GHSA-ph3c-p786-j4rp has a fix inside the callers' ranges**: tar 7.5.24 (2026-11-26 17:40 UTC; past the
  seven-day rule on 2026-12-03 17:40 UTC, in the security lane now). The exception is honest - it needs a crafted
  archive like the rest - but a fix is better than a decision. Taking 7.5.24 is a separate change: every tar
  decision names `pkg:npm/tar@7.5.23`, so all eighteen move to 7.5.24 with it (the gate fails on another version
  until they do), this one is deleted, and the callers are read against 7.5.24.
- **What the argument does not cover**: a compromise of electron-builder itself (its npm package carries the
  checksums; whoever can change them can run code in the build without tar's help), and a developer's own
  machine with `ELECTRON_BUILDER_*` settings is covered only as far as those cannot switch the checksums off -
  they cannot, in the versions read.

**The documents.** vex/decisions.yaml: seventeen decisions (`pkg:npm/tar@7.5.23`, releases from 4.5.3,
`decided_on: 2026-12-02`, under the standing decision); vex/jacarium-4.5.3.openvex.json regenerated (79
statements). `tests/npm-audit-clean.test.mjs` prints each excepted finding and one line for the guard with the
callers and the facts it found. To remove with the first tar entry, once app-builder-lib and node-gyp accept
tar 8.


## 2026-12-02 - tar@7.5.24 through the security lane (GHSA-ph3c-p786-j4rp fixed); the sixteen other tar decisions move to 7.5.24

Reason: GHSA-ph3c-p786-j4rp

- tar@7.5.24: installed 7.5.23 -> 7.5.24, 5.4 days old, publisher GitHub Actions, signatures 1, provenance https://github.com/isaacs/node-tar refs/tags/v7.5.24, files 11 changed / 0 added / 0 removed

Checks after the install: .npmrc still min-release-age=7; lockfile: 1 entry changed, all the named packages' own, integrity = registry; npm audit: 6 vulnerabilities; npm audit signatures: ok; test-only packages reinstalled (playwright-core@1.65.1), lockfile untouched

**Why.** GHSA-ph3c-p786-j4rp (CVE-2026-140242, high in GitHub's database: a PAX `size=Infinity` is accepted,
the entries after it are lost and re-packing throws) is the one tar advisory with a fix in the 7.x line, and a
fix is better than the decision the entry above gave it. `npm run deps:urgent -- tar@7.5.24 --reason
GHSA-ph3c-p786-j4rp`: no red flag, no `--force`. (The script ends with exit 1 because its closing `npm audit`
is not 0 - the 6 it counts are tar's remaining advisories and the packages above tar; see below.)

**The package.** Published 2026-11-26 17:40 UTC (5.4 days old) by GitHub Actions through Trusted Publishing,
as 7.5.23, with SLSA provenance from github.com/isaacs/node-tar's release.yml at refs/tags/v7.5.24; registry
signature present; no dependency change, no install script. **The diff, read:** `dist/commonjs/pax.js` and
`dist/esm/pax.js` - a PAX `size` must be a string of plain digits and a safe integer, otherwise the record is
ignored (before: anything `>= 0`, which `Infinity` is); the two minified bundles and the maps rebuilt from
that; package.json's version. Eleven files changed, none added or removed. `extract()` and `create()` are not
touched: the call shapes of app-builder-lib and node-gyp give the same result on the installed 7.5.24 as on
7.5.23 (create with a file, extract with a file and `strip: 1`, node-gyp's filtered extract and its piped
download).

**The lock.** One copy of tar serves both parents (app-builder-lib `^7.5.7`, node-gyp `^7.5.4`), and it is
7.5.24: package.json gains the exact override `"tar": "7.5.24"` (a plain update would be refused until
2026-12-03 17:40 UTC, when 7.5.24 is seven days old; the override can go then, or stay as the pin the decisions
name). Lockfile: tar's entry alone, integrity equal to the registry's. .npmrc still min-release-age=7.

**The decisions.** The decision for GHSA-ph3c-p786-j4rp is deleted. The other seventeen tar decisions
(GHSA-25mm-r35j-6hgm and the sixteen of the entry above) move from `pkg:npm/tar@7.5.23` to
`pkg:npm/tar@7.5.24`, after checking that each advisory's range still reaches 7.5.24 - `npm audit` names all
seventeen for it (fifteen with `< 8.0.0`, one `< 8.0.2`, one moderate `< 8.0.0`) and no longer names
GHSA-ph3c-p786-j4rp - and that the diff changes nothing their reasons rest on (it narrows what the PAX parser
accepts; the callers, the archives' origin and the configuration are what they were). vex/jacarium-4.5.3
.openvex.json is regenerated: 78 statements, seventeen for tar 7.5.24.

After: `npm audit` 6 high - tar with its sixteen excepted high advisories (and the moderate one), and
app-builder-lib, dmg-builder, electron-builder, electron-builder-squirrel-windows and node-gyp, which npm counts
because they depend on tar; `npm audit --omit=dev` 0. tests/npm-audit-clean.test.mjs passes, prints the sixteen
exceptions, and guards the fix (tar 7.5.24 or later in the lock, dev only, an exact override).


## 2026-12-02 - json-glib (CVE-2026-120194) and libmodulemd: nothing taken, both errata are under the lane's two days

The 4.5.3 release gate (Grype 0.121.0, the database of 2026-12-02) fails on both architectures on **json-glib
1.6.6-1.el9** (CVE-2026-120194, High; fixed in 1.6.6-1.el9_9.1) and lists libmodulemd 2.13.0-2.el9
(CVE-2026-92824 / CVE-2026-92823, Medium, not gating; fixed in 2.13.0-3.el9_9). Checked at 08:10 UTC;
deploy/Containerfile is unchanged and no VEX decision is written.

**The errata** (`scripts/verify-rpm-update.sh --advisory ...`, the CSAF documents):

- **RHSA-2026:104787**, json-glib, Important, CVE-2026-120194, released **2026-12-01 05:21:43 UTC - 1.1 days
  old**; two days old on **2026-12-03 05:21:43 UTC**. The one red flag of the verifier. Otherwise in order:
  json-glib-1.6.6-1.el9_9.1 is among the erratum's fixed packages, `microdnf upgrade` in the pinned base
  installs exactly that build, signed by Red Hat's release key (199e2f91fd431d51), vendor Red Hat, built
  2026-11-26.
- **RHSA-2026:106120**, libmodulemd, Moderate, CVE-2026-92822 / 92823 / 92824, released **2026-12-01 17:06:05
  UTC - 0.6 days old**; two days old on **2026-12-03 17:06:05 UTC**. The same single red flag;
  libmodulemd-2.13.0-3.el9_9 installs, same key, built 2026-11-10.
- Both builds are served for both architectures: `microdnf repoquery` inside the pinned base
  (9.9-1796072640), linux/arm64 and linux/amd64, lists json-glib-1.6.6-1.el9_9.1 and
  libmodulemd-2.13.0-3.el9_9 for aarch64 and for x86_64. So from the times above the lane can raise both with
  `SECURITY_LANE_EVRS="json-glib-1.6.6-1.el9_9.1 libmodulemd-2.13.0-3.el9_9"` and no force.

**Is the json-glib flaw reachable in the image?** No, as far as the image itself shows (the 4.5.3 builds of
both architectures inspected). CVE-2026-120194 is an endless loop in `json_path_query()` for a JSONPath slice
with a negative step; Red Hat's statement: an attacker has to supply the JSONPath expression, and
"applications that only use fixed, application-defined JSONPath expressions are not exposed".

- The only thing that links libjson-glib is `librhsm.so.0` (Red Hat's subscription library), which only
  libdnf and `/usr/bin/microdnf` link. librhsm calls `json_path_query` with one expression compiled into it,
  `$.products[*].content[*]` - fixed, no slice, not input.
- microdnf runs while the image is built (the install and lane lines of deploy/Containerfile) and never
  after: the entrypoint runs no package tool, the backend and the central server never start one, the
  container runs as uid 1001.
- The GObject typelib (`Json-1.0.typelib`) is in the image, but there is no PyGObject and nothing in the
  application imports `gi`; Python, Node.js, Caddy, ssh and Taskwarrior do not load json-glib.

The same holds for libmodulemd: libdnf (so microdnf, at build time, on Red Hat's own repository metadata)
and the `modulemd-validator` tool are its only users; the flaws need crafted module metadata.

**The options:**

1. Wait: json-glib through the lane from 2026-12-03 05:21:43 UTC, and libmodulemd with it from 17:06:05 UTC
   the same day (or json-glib alone at 05:21 - libmodulemd is not gating).
2. The maintainer's explicit exception to the two days for json-glib (as for sqlite on 2026-12-01): the build
   is Red Hat's, signed, served on both architectures; only its age is short.
3. A `not_affected` decision for CVE-2026-120194 (vulnerable code not in the execute path: the one
   `json_path_query` call takes a fixed expression, in a library only the build-time package manager loads)
   for 4.5.3, and the package raised in the next release. The maintainer's decision; not written here.


## 2026-12-02 - json-glib 1.6.6-1.el9_9.1 through the lane under the maintainer's explicit exception to the two-day floor (RHSA-2026:104787)

**The exception.** The maintainer's explicit exception to the lane's two-day floor, 2026-12-02, for json-glib
1.6.6-1.el9_9.1 alone (RHSA-2026:104787, Important, CVE-2026-120194), so that 4.5.3 carries the fix and its
release gate passes without a decision about reachability. The erratum was released 2026-12-01 05:21:43 UTC and
was 1.1 days old at the change (two days on 2026-12-03 05:21:43 UTC). libmodulemd (RHSA-2026:106120, Moderate,
not gating) is not part of the exception: it waits for the lane's two days or the next base image.

**The checks** (`scripts/verify-rpm-update.sh --advisory RHSA-2026:104787 json-glib-1.6.6-1.el9_9.1`, 08:40 UTC):
one red flag, the age - what the exception is for. Everything else holds: the build is in the erratum's fixed
list (aarch64, x86_64 and the other architectures); `microdnf upgrade json-glib` in the pinned base
(9.9-1796072640) installs exactly 1.6.6-1.el9_9.1; signed RSA/SHA256 by Red Hat's release key
(199e2f91fd431d51), vendor Red Hat, Inc., built 2026-11-26, source json-glib-1.6.6-1.el9_9.1.src.rpm; the
repositories serve it for x86_64 and aarch64 (`microdnf repoquery` in both variants of the base, the entry
above).

**The change.** deploy/Containerfile: `SECURITY_LANE_EVRS="json-glib-1.6.6-1.el9_9.1"` - the lane's own
mechanism, so microdnf upgrades to exactly that build and `rpm -q` asserts it; the exception is in the comment
above the line. Nothing else is raised: the base has json-glib 1.6.6-1.el9, and the upgrade touches that
package alone. `LANE_BASE_EVRS` and `UTIL_LINUX_MIN` are unchanged. The list is to be emptied again by the base
image that carries the build (json-glib then moves to `LANE_BASE_EVRS`, like the earlier lane builds).

**Built and scanned** (`podman build --no-cache --platform linux/arm64 | linux/amd64 --format docker -f
deploy/Containerfile`, 2026-12-02): in both builds microdnf replaces json-glib 1.6.6-1.el9 with
1.6.6-1.el9_9.1 from ubi-9-baseos-rpms and nothing else, the `rpm -q` assert passes, and `rpm -q json-glib` in
the finished image answers json-glib-1.6.6-1.el9_9.1 (aarch64 and x86_64). The release gate on each saved
image - Grype 0.121.0, database built 2026-12-02 06:27 UTC, `--vex vex/jacarium-4.5.3.openvex.json
--ignore-states not-fixed,wont-fix --fail-on high` - passes on both: no High or Critical; json-glib is no longer
reported; what remains is libmodulemd 2.13.0-2.el9 (CVE-2026-92822 / 92823 / 92824, Medium, fixed in
2.13.0-3.el9_9), which does not gate. tests/container_reproducible.test.py and tests/vex.test.py pass.


## 2026-12-02 - osv-scanner.toml: the not_affected decisions in the form OpenSSF Scorecard reads; generated, never edited

Nothing is installed here. After 4.5.3, OpenSSF Scorecard's Vulnerabilities check on the public repository
reports "17 existing vulnerabilities detected": the seventeen tar advisories decided `not_affected` above.
Scorecard runs OSV-Scanner over the repository's lock files and does not read OpenVEX, so the decisions never
reach it. They do now, through the one file OSV-Scanner loads by itself.

**What was verified in the sources** (not assumed):

- .github/workflows/scorecard.yml pins `ossf/scorecard-action@fa7117db...` (v2.5.0), whose go.mod requires
  `github.com/ossf/scorecard/v5 v5.6.0` and `github.com/google/osv-scanner/v2 v2.5.1`.
- Scorecard v5.6.0, `checks/raw/vulnerabilities.go`: the check passes `RepoClient.LocalPath()` - the checkout
  of the repository - to `ListUnfixedVulnerabilities`; `clients/osv.go`: that calls `osvscanner.DoScan` with
  `DirectoryPaths: [localPath]`, `Recursive: true` and no `ConfigOverridePath`, and takes the ids from the
  results DoScan returns.
- osv-scanner v2.5.1, `pkg/osvscanner/osvscanner.go`: with no override, `finalizeScanResult` filters the results
  with the config manager; `pkg/osvscanner/filter.go`: per scanned source, `configManager.Get(source path)`, and
  a vulnerability is dropped when `ShouldIgnore` matches its id or any alias; `internal/config/manager.go`:
  `Get` loads `osv-scanner.toml` from the directory of the scanned file; `internal/config/config.go`: an
  `[[IgnoredVulns]]` entry has `id`, `ignoreUntil` and `reason`, and is ignored only while `ignoreUntil` is in
  the future (or unset).
- So a committed `osv-scanner.toml` beside package-lock.json is honoured by the Scorecard version we run. The
  file is per directory: it speaks for the root package-lock.json, not for jacarium-central/ or backend/.
- The public repository gets it without a change: scripts/export-source.sh exports every file git tracks, the
  dot-paths aside, and scripts/publish-release.sh exports with it.

**Shown with the scanner itself** (osv-scanner 2.5.1 - the version Scorecard embeds, its digest as GitHub
reports it - and 2.7.0, the one .github/tools.env pins, its sha256 as pinned; in a container over an export of
the tracked tree, scanned recursively with no `--config`): without the file, 17 findings, every one tar 7.5.24
in package-lock.json - Scorecard's seventeen; with it, those seventeen are filtered ("Loaded filter from
.../osv-scanner.toml", each id with its reason) and nothing else changes; with transitive resolution off, as
Scorecard runs it, the scan then ends with no finding and exit 0. (With the command line's default resolution,
both runs also list eight advisories it derives from the unpinned backend/requirements.txt - versions the lock
does not install, which Scorecard does not report; the file neither adds nor hides them.)

**How the file is made and kept in step.** `scripts/vex.py --osv-lock-config osv-scanner.toml` (`npm run vex --
--version <version> --osv-lock-config osv-scanner.toml`) writes one `[[IgnoredVulns]]` entry for each decision
in vex/decisions.yaml that is `not_affected`, speaks for the version, and names an npm component at a version
package-lock.json resolves. The last condition binds the ignore to the build that was reviewed: when the lock
moves tar to another version the entry is gone on the next generation, and the advisory is reported again if
it still applies. The reason is the component, the decision's justification and the start of its impact
statement; `ignoreUntil` is 90 days after `decided_on` (or `reviewed_on`, when a later review is recorded in
the decision) - past it the scanners report the advisory again until someone looks. Only advisories with a
decision are named; the file has no package-wide rule, and the test refuses one. Today: 18 entries - the
seventeen tar advisories (until 2027-03-02) and minimatch's GHSA-g3hv-75wg-m249 for the 3.1.5 / 5.1.9 copies
(decided 2026-11-03, until 2027-02-01).

tests/vex.test.py fails when the file and the decisions differ in either direction: the committed text must
equal a fresh generation for package.json's version; every entry needs its decision; every such decision needs
its entry; each entry has an id, a reason and an ignoreUntil and nothing else. scripts/release.cjs regenerates
the file with the release's VEX document, because the version decides which decisions apply. After a change to
vex/decisions.yaml or to an npm version a decision names: run the command above and commit the result.

**What it does not change.** The release gates are as they were: tests/npm-audit-clean.test.mjs reads `npm
audit` and its own guarded exceptions, the Grype gate reads the OpenVEX document, and scan.yml's lock-file scan
keeps its own generated ignore list (`--config`, all three lock files). The file only stops a scanner that
cannot read OpenVEX from re-reporting what is already decided, with the reason next to each id.

## 2026-12-02 - the Dependabot round for 4.5.4: ordinary updates past the seven days; chart.js and the base image wait

Checked at 09:30 UTC (the seven-day line: 2026-11-25 09:30 UTC). Nothing here went through the security lane:
every version taken is older than seven days. The open pull requests, ported by hand:

**Taken.**
- npm, the root group (#58), installed under `min-release-age=7`: **dompurify 3.4.17 -> 3.5.0** (2026-11-22, the
  same publishing account as 3.4.17), marked 18.2.0 -> 18.3.0 (2026-11-24, provenance), prettier 3.9.10 -> 3.10.1
  (2026-11-12), @types/react 19.3.0 -> 19.3.2 (2026-11-25 08:36 UTC), eslint-plugin-react-refresh 0.5.7 -> 0.5.8
  (2026-11-15, provenance). dompurify's notes name sanitizer bypasses with `SAFE_FOR_TEMPLATES` and `IN_PLACE`
  and two behaviour changes (`IN_PLACE` throws; a DOM node given as input loses some elements). OSV lists no
  advisory id for dompurify yet (asked for 3.4.17 and 3.5.0). The app uses none of the three: its twelve call
  sites (src/utils/interactiveMarkdown.js, latexBlocks.js, mermaidDiagrams.js, updateNotes.js and five
  components) all pass strings, with the default configuration or an allow-list - so the fixed paths were not
  reachable here, and no VEX statement is needed. The preview, sanitize, export and mermaid tests pass on
  3.5.0 with marked 18.3.0, the byte-equality ones among them (preview-incremental, preview-html-document,
  export-slices).
- npm, jacarium-central (#50): lib0 0.2.117 -> 0.2.120 (2026-11-09, the same publisher; no install script,
  the same single dependency).
- pip (#22, #24-27), re-locked with backend/lock-requirements.sh under the cooldown (releases up to
  2026-11-25): boto3 1.44.3 with botocore 1.44.11 and s3transfer 0.19.3; **flask-socketio 5.7.2, which requires
  python-socketio >= 5.18.0** - so the direct pin python-socketio moves 5.16.2 -> 5.18.1 with python-engineio
  4.15.1 (the pull request alone does not resolve); google-auth 2.62.2; selenium 4.52.0, which requires
  certifi >= 2026.10.23 - so certifi moves to 2026.11.20 and its line leaves cooldown-exceptions.txt (2026.10.19
  is 43 days old; the file says a line can go after seven); **lancedb 0.41.0** with lance-namespace 0.13.0 and
  its urllib3 client. scripts/verify-pypi-release.py over the twelve: no change of publisher or provenance
  (google-auth, selenium, certifi and lancedb publish attestations, from the same publishers as before; the rest
  publish none, as before), every digest matches; its flags are the version ranges between siblings (boto3 /
  botocore, flask-socketio / python-socketio, lance-namespace / its client), more network calls in network
  code (engineio's servers, google-auth's transports), google-auth dropping its optional `rsa` extra, and
  lancedb publishing an sdist for the first time (maturin).
  lancedb 0.41.0 no longer trusts embedding settings stored in a table's metadata. backend/vector_db.py never
  stores any: it embeds with fastembed itself and creates `document_chunks` from plain rows, so nothing has to
  be allowed (`allow_remote_code` / `allow_endpoint` are not used). Checked both ways: the RAG and index tests
  pass, and a table written by 0.40.0 (a throwaway environment) opens under 0.41.0 with no metadata, and
  searches, filters, adds, deletes and updates.
- GitHub Actions, pinned by SHA: github/codeql-action 4.39.3 -> 4.39.4 (#53-55; released 2026-11-20, the tag's
  commit `1bd86f2fdb4b86187fa4059f16f31a3202acc9ea`, a verified commit) and ossf/scorecard-action 2.5.0 -> 2.6.0
  (#56; 2026-11-19, `23f22cd43608bae7a1f1fa2603d7314dee9538a5`, a verified tag and commit). 2.6.0 runs Scorecard
  v5.7.0, whose Vulnerabilities check moves to osv-scanner 2.7.1; its notes say nothing about how
  osv-scanner.toml is read. **The repository's "allowed actions" setting names the scorecard-action SHA**
  (docs/security/github-settings.md, updated): it has to change with the pin.
- golang:1.27.4-alpine, the manifest list `sha256:70bd7dde...b280` (#52; pushed 2026-11-16): its linux/amd64 and
  linux/arm64 images are the ones of the list pinned before (`ea30e256...` and `e8e55b7b...`, pushed 2026-11-10);
  the list gained two entries for other platforms. Nothing this build uses changes.

**Not taken.**
- **chart.js 4.6.2** (in #58; 2026-11-23): the registry's record says the release has a provenance attestation,
  and `https://registry.npmjs.org/-/npm/v1/attestations/chart.js@4.6.2` answers 404 (4.6.1's answers 200), so
  `npm audit signatures` fails with it installed. Held at 4.6.1 (with @kurkle/color 0.3.4) until the
  attestation can be read; it fixes no advisory.
- **The base image** (#49). The tag in the pull request, `9.9-1796160851`, does not exist in the registry; the
  build is `ubi9-minimal:9.9-1796160797` (the bare tag `1796160851` is the same build; manifest list
  `sha256:8f9823218c47955ba8bb32eb9840a3c0ee5c95a026f301cc96d041afa9fec411`, as the catalog lists it), pushed
  **2026-12-01 22:40 UTC - half a day old**. Against the pinned 9.9-1796072640 its 109 packages differ in two:
  json-glib 1.6.6-1.el9_9.1 (RHSA-2026:104787) and libmodulemd 2.13.0-3.el9_9 (RHSA-2026:106120). It would empty
  SECURITY_LANE_EVRS and make a libmodulemd entry unnecessary. Two days old on **2026-12-03 22:40 UTC** (the
  lane: it fixes both errata), seven days on **2026-12-08 22:40 UTC**. Its image signature was not verified
  here (no cosign on this machine). deploy/Containerfile's base and lane lines are unchanged.
- libmodulemd 2.13.0-3.el9_9 through SECURITY_LANE_EVRS: its erratum is two days old on 2026-12-03 17:06 UTC,
  after this check.

`npm audit`: the documented tar exception only (tests/npm-audit-clean.test.mjs passes); `npm audit signatures`
clean in both npm projects; `npx vite build`, lint and the privacy scan pass.

## 2026-12-03 - the allowed-actions setting now names scorecard-action v2.6.0

The 4.5.4 round moved `.github/workflows/scorecard.yml` to `ossf/scorecard-action@23f22cd43608bae7a1f1fa2603d7314dee9538a5`
(v2.6.0, Scorecard v5.7.0 with osv-scanner 2.7.1). The public repository's Actions permissions still named the v2.5.0
SHA, so the Scorecard run of the 4.5.4 push ended in a startup failure ("action is not allowed"). On 2026-12-03 the
maintainer changed the setting to the v2.6.0 SHA, as docs/security/github-settings.md describes. A run that fails at
startup cannot be re-run, so this note goes out as a development snapshot, whose push to main runs Scorecard again.

The first edit of the setting on 2026-12-03 named a mistyped SHA, so the Scorecard run of the development snapshot
was refused as well; the setting was then corrected to exactly `ossf/scorecard-action@23f22cd43608bae7a1f1fa2603d7314dee9538a5`,
and this correction goes out as the next development snapshot to run Scorecard again.


## 2026-12-02 - tar: two more advisories (GHSA-9hmx-4f52-v64x, GHSA-xm6h-2993-3ch9), decided like the sixteen; nothing to install

Two more of node-tar's advisories of 2026-11-28 reached GitHub's reviewed database on 2026-12-02 (18:28 and
18:33 UTC), and the Scan workflow on main fails on them: tar 7.5.24, dev only, package-lock.json (`npm audit`
high for both; `--omit=dev` 0). Checked at 22:50 UTC.

**No fix to take.** Both are fixed in tar 8.0.0 alone. 7.5.24 is the last 7.x release (the registry lists
nothing after it; the newest is 8.1.0), and the newest node-gyp (13.1.0) and app-builder-lib (26.18.0) still
ask for `^7.5` - the reasons of the 2026-12-01 entry stand, tar 8 is not usable by node-gyp. So these are
decisions, under the maintainer's standing decision of 2026-12-02 for dev-only tar findings.

| id | code path | precondition | reachable? | decision |
|---|---|---|---|---|
| GHSA-9hmx-4f52-v64x (CVE-2026-140231) | reading a compressed archive from a file (`x({ file })`, `t({ file })`): each chunk is inflated at once and buffered in a paused entry, and zero-size entries queue without a limit | a crafted compressed archive that stays under the decompression-ratio limit (memory use) | no: the extract() that runs here reads electron-builder's toolset archives, sha256 pinned and checked before extraction | not_affected, cannot be controlled by adversary |
| GHSA-xm6h-2993-3ch9 (CVE-2026-140230) | async extract: the path reservations build every parent prefix of a link entry's linkpath, which has no depth limit | a crafted archive with a very deep linkpath (heap exhaustion, the process aborts) | no, as above | not_affected, cannot be controlled by adversary |

Both sit on the path the build does use - app-builder-lib's `tar.extract({ file, cwd, strip: 1 })` - so what
keeps them out is only where the archives come from; that is what `tarProvenanceGuard` checks on every run
(the entry of the seventeen), and nothing these two need is outside it: no guard change. An honest limit of
the first one: a legitimate archive that is simply large is inflated the same way; the toolset archives are
the ones every build already extracts, and their bytes are pinned.

**The documents.** vex/decisions.yaml: the two decisions (`pkg:npm/tar@7.5.24`, releases from 4.5.4,
`decided_on: 2026-12-02`). From 4.5.4 because package.json on main says 4.5.4 and two things read that
version: scan.yml builds OSV-Scanner's ignore list from the decisions for it, and build.yml compares the
committed vex/jacarium-4.5.4.openvex.json with a fresh generation. So that document is regenerated with its
own timestamp (78 -> 80 statements) and equals a fresh generation again; the copy attached to the v4.5.4
release is the one of the release and does not have the two statements (tar is in neither product, so the
weekly rescan of the release's SBOMs does not meet them). vex/jacarium-4.5.3.openvex.json is untouched.
osv-scanner.toml is regenerated: 20 entries (tar's nineteen, minimatch's one).

**Checked.** scan.yml's own step, with the pinned osv-scanner 2.7.0 (`scan --config <the generated list> -L
package-lock.json -L jacarium-central/package-lock.json -L requirements.txt:backend/requirements.lock`): with
the decisions of main it ends 1 on exactly these two ids; with these decisions, no finding and exit 0.
tests/npm-audit-clean.test.mjs excepts eighteen high findings for tar now, each printed, the guard passing;
tests/vex.test.py's drift test holds the file and the decisions together.


## 2026-12-03 - the survey before the next release: base image ubi9-minimal 9.9-1796160797 through the security lane; ordinary npm updates, vite 8.4.0, codeql-action 4.39.5; Electron 45.6.x, chart.js and the rest wait

Checked from 22:40 UTC (the seven-day line: 2026-11-26 22:40 UTC; the lane's two-day line: 2026-12-01 22:40
UTC). No new advisory was found anywhere: `npm audit` reports the nineteen tar advisories already decided
and nothing else (root; `--omit=dev` 0; jacarium-central 0), OSV has no finding for the 112 packages of
backend/requirements.lock, and Red Hat released no erratum after 2026-12-01 for an el9_9 build of a package in
the image. So the one thing through the security lane is the base image; everything else taken is past the
seven days.

**Base image 9.9-1796072640 -> 9.9-1796160797, the security lane at 2.0 days.** Pushed 2026-12-01 22:40:42 to
22:40:49 UTC (Red Hat's catalogue, per architecture), pinned at about 22:50 UTC on 2026-12-03 - past the two days
by minutes; seven days on 2026-12-08 22:40 UTC. Manifest list
`sha256:8f9823218c47955ba8bb32eb9840a3c0ee5c95a026f301cc96d041afa9fec411` (amd64
`sha256:ad46a275b07f104fed21342bb7c84928d966aaf1d3dd280e384f734b6db8ad8d`, arm64
`sha256:d2f7dc444d3eb41ca947c4942fb1adcc97cc6ec44544461738a32d265305f17a`), the digest the catalogue lists for
`9.9-1796160797` / `latest`, and the newest build there is. What puts it in the lane are the two errata it
carries, both past their own two days (`scripts/verify-rpm-update.sh --advisory ... --no-container`, no red
flag for either):

- **RHSA-2026:104787**, json-glib 1.6.6-1.el9_9.1, Important, CVE-2026-120194, released 2026-12-01 05:21:43
  UTC (2.7 days) - the build `SECURITY_LANE_EVRS` has raised since 2026-12-02;
- **RHSA-2026:106120**, libmodulemd 2.13.0-3.el9_9, Moderate, CVE-2026-92822 / 92823 / 92824, released
  2026-12-01 17:06:05 UTC (2.2 days).

Checked in both architecture variants, pulled by digest: 109 packages, as before; against 9.9-1796072640 the
package list differs in exactly those two (json-glib 1.6.6-1.el9 -> 1.6.6-1.el9_9.1, libmodulemd 2.13.0-2.el9
-> 2.13.0-3.el9_9), nothing added or removed; every package is signed by Red Hat's release key
(199e2f91fd431d51; the two `gpg-pubkey` entries aside); `rpm -V` of the two is clean. **The image signature
was verified this time**: `skopeo copy` under a policy that rejects everything but images signed by
`RPM-GPG-KEY-redhat-release` (fingerprint 567E 347A D004 4ADE 55BA 8A5F 199E 2F91 FD43 1D51, the lookaside at
access.redhat.com/webassets/docker/content/sigstore) accepts the manifest list and both architecture
manifests, and the same policy refuses an image from another registry. With the runtime packages installed,
`microdnf upgrade` in the new base answers "Nothing to do" on both architectures: the repositories hold
nothing newer.

deploy/Containerfile: both `FROM` lines move to the new digest; `SECURITY_LANE_EVRS=""` (nothing is upgraded
at build time again); `LANE_BASE_EVRS` gains `json-glib-1.6.6-1.el9_9.1` and `libmodulemd-2.13.0-3.el9_9`, so
a base without exactly these fails the build by name. `UTIL_LINUX_MIN` is unchanged. No VEX decision changes
(there is none for either package), so the OpenVEX document and osv-scanner.toml are as they were.

**Other errata.** Red Hat's security data, every erratum released after 2026-11-29 (485), matched against
the 133 packages of the runtime image and their source packages: besides the two above and sqlite's
RHSA-2026:104830 (in the base since 2026-12-01), only builds for the extended-update streams (el9_2, el9_4,
el9_6, el9_8: rpm, json-glib, xz, curl) - none for el9_9. Unfixed and not gating (Grype: `not-fixed`; Red Hat:
"Affected", no erratum for RHEL 9 yet), to be watched: CVE-2026-124851 (libzstd 1.5.5-1.el9, Important, public
2026-11-21), CVE-2026-137992 and CVE-2026-76641 (expat 2.5.0-9.el9_9.8, Important), CVE-2026-57585
(python3.14-pip-wheel 25.2-3.el9_8.5, Important: the msgpack copy pip vendors).

**npm, taken through the ordinary lane** (installed under `min-release-age=7`, untouched):

- @codemirror/commands 6.11.1 -> 6.11.2 and @codemirror/search 6.7.2 -> 6.7.3 (2026-11-25), @codemirror/view
  6.43.15 -> 6.44.2 (2026-11-26 18:33 UTC), @lezer/markdown 1.8.1 -> 1.8.2 (2026-11-25; 1.8.3 of 2026-11-30
  waits) - the same publishing account as before, no provenance, as before; @types/react 19.3.2 -> 19.3.3;
  **pkijs 3.4.2 -> 3.4.3** (2026-10-21; provenance, built from PeculiarVentures/PKI.js; the `latest` tag is the
  4.x line, which is why no pull request proposed it); **react-colorful 5.8.1 -> 5.8.2** (2026-11-25). The
  last one changed how it is published: 5.8.1 came from the maintainer's own account, 5.8.2 from GitHub
  Actions with a provenance attestation (built from omgovich/react-colorful, `refs/heads/master`,
  `.github/workflows/release.yml`), and its homepage moved to a domain of its own. Its tarball was therefore
  read: the same 32 files; package.json changes the version, the release scripts and size limits; the bundles
  change in the pointer handling alone (a `touchcancel` listener, mouse events ignored for 800 ms after a
  touch) - no new dependency, script, network or file use. Seven lock entries change, none is added.
- **vite 8.3.8 -> 8.4.0** (2026-11-26 10:59 UTC) with rolldown 1.2.19 -> 1.3.4 (2026-11-26 13:39 UTC) and
  @oxc-project/types 0.160.0, all with provenance from their own repositories; a commit of its own, because
  it **adds a package to the lock**: `napi-windows-process-start-time` 0.1.0 (2026-11-13), an optional
  dependency of vite - a prebuilt N-API addon for Windows alone (`os: win32`), which vite's command lock
  imports only when `process.platform === "win32"` and falls back to PowerShell without. It is a development
  dependency, has no install script, no `binding.gyp` and no dependency, carries provenance (built from
  sapphi-red/napi-windows-process-start-time at tag v0.1.0, published by GitHub Actions), and npm installs it
  on none of the platforms the project builds on (Linux, macOS): it is not in node_modules here and not in
  the image. The tar provenance guard and tests/terminal-native-module.test.mjs pass unchanged. The wasm
  binding of rolldown no longer depends on @emnapi/core, @emnapi/runtime, @emnapi/wasi-threads,
  @napi-rs/wasm-runtime and its @tybys/wasm-util, which leave the lock. If a Windows-only native addon in
  the development tree is not wanted, reverting that one commit puts vite back on 8.3.8.
- GitHub Actions: **github/codeql-action 4.39.4 -> 4.39.5** (released 2026-11-24), the five pins together
  (codeql.yml init and analyze, scan.yml twice, scorecard.yml):
  `915412ff23e8b7659517e607487dbeae018f2934`, the commit the v4.39.5 tag points at, a verified commit, 17
  commits ahead of the 4.39.4 pin; the release moves the default CodeQL bundle to 2.27.6. The allowed-actions
  setting names no codeql-action SHA (GitHub's own actions are allowed as such), so nothing changes there.

**Not taken.**

- **chart.js 4.6.2** (2026-11-23): `https://registry.npmjs.org/-/npm/v1/attestations/chart.js@4.6.2` still
  answers 404 while the registry record names an attestation (4.6.1's answers 200), so `npm audit signatures`
  would fail with it. It also moves its one dependency from `@kurkle/color ^0.3.0` to `^0.6.6`. No advisory.
  Held at 4.6.1.
- **Electron 45.6.0** (npm 2026-12-02 05:30 UTC: Chromium 156.0.8078.114, Node 24.23.0, a dangling pointer on
  releasing a shared texture, a zstd backport) and **45.6.1** (npm 2026-12-03 14:57 UTC: Chromium
  156.0.8078.129 and 109 cherry-picks from ANGLE, Chromium, Dawn, dxc, leveldb, Skia and V8, #56151). Neither
  names an advisory - no CVE id in the release notes or the pull requests, and Electron's published
  advisories are all patched by 45.1.0 - so, as with 45.2.3 and 45.5.0, nothing puts them in the security
  lane: the ordinary lane opens on 2026-12-09 05:30 UTC and 2026-12-10 14:57 UTC. Several of the cherry-picks
  are memory-safety fixes by their own titles (one is marked `[security]`), and Chrome's stable update of
  2026-12-01 names 229 CVEs for the 158 line; whether to take 45.6.1 earlier is the maintainer's decision.
- **Node.js 26.14.0** (2026-11-30, not a security release): seven days on 2026-12-07. 26.13.1 stays.
- **Python 3.14.11**: not released (python.org's release list and download directory, and
  actions/python-versions, end at 3.14.10).
- **Go, Caddy**: Go 1.27.4, Caddy 2.11.9 and x/crypto 0.59.0 are the newest. Newer, without an advisory
  against the pinned version, so the pins (each raised for an advisory) stay: x/net 0.63.0 (2026-11-17), chi
  5.5.0, go-jose/v4 4.1.9, klauspost/compress 1.20.5; OpenTelemetry 1.48.0 is of 2026-12-03. OSV over the
  160 modules of `caddy build-info` in the built image and the Go 1.27.4 standard library: the three go-jose
  v3 advisories already decided in vex/decisions.yaml, nothing else.
- **pip**: nothing. Every open pull request was ported on 2026-12-02; no locked version has an advisory.
  Releases past the seven days exist for a number of pins (among the direct ones cryptography 50.0.2,
  PyYAML 6.0.4, markdownify 1.2.4, python-dotenv 1.2.4, pytz 2026.6, google-auth 2.63.1, boto3 1.44.12,
  selenium 4.54.0, markdown 3.11.4, Flask-Compress 1.26, gunicorn 27.0.1); they were not re-locked here
  because this checkout has no backend environment to run the backend tests against. Under seven days:
  lancedb 0.42.1, python-socketio 5.19.0 with python-engineio 4.15.2, cryptography 51.0.0, bcrypt 5.1.0. The
  image's pinned pip 26.2.1 has a successor, 26.3 (2026-11-02), no advisory.
- The dependencies added this week - @codemirror/autocomplete 6.20.4, language-data 6.5.2, legacy-modes
  6.5.5, the lang-* packages, @xterm/xterm 6.0.0 with addon-fit 0.11.0 and addon-web-links 0.12.0,
  @lydell/node-pty 1.2.0-beta.18 and its platform packages, pdfjs-dist 6.5.438: each is the newest release of
  its package, and OSV lists no advisory for any.
- Seen and left for their own round (no advisory; not what this survey was asked): the pinned CI tools have
  newer releases past the seven days (grype 0.122.1, syft 1.57.2, cosign 3.1.6, osv-scanner 2.7.1, scorecard
  5.7.0); actions/setup-node 7.2.0 is of 2026-12-02; mermaid 12.4.0 (2026-11-27), dompurify 3.5.1
  (2026-12-02), rolldown 1.4.0 and tar 8.x are inside their seven days or outside the ranges.

**Built and scanned** (`podman build --no-cache --platform linux/arm64 | linux/amd64 --format docker -f
deploy/Containerfile`, podman 5.3.1): both builds
succeed with no package upgraded in the runtime stage, the `rpm -q` asserts pass, and the finished images
answer json-glib-1.6.6-1.el9_9.1 and libmodulemd-2.13.0-3.el9_9 (aarch64 and x86_64), 133 packages each, Caddy
v2.11.9 on Go 1.27.4, Node 26.13.1, Python 3.14.10. The release gate on each saved image - Grype 0.121.0
(fetched with .github/scripts/fetch-tool.sh: the sha256 of .github/tools.env and the signed checksums), database
built 2026-12-03 06:27 UTC, `--vex vex/jacarium-4.5.4.openvex.json --ignore-states not-fixed,wont-fix --fail-on
high` - **passes on both, exit 0, "No vulnerabilities found"**: libmodulemd is no longer reported. Without the
VEX document and the state filter the arm64 image has 271 matches, every one `not-fixed` or `wont-fix` (268
RPM, the three go-jose v3 ones), none with a fix available.

`npm audit signatures` is clean in both npm projects; tests/npm-audit-clean.test.mjs (the guard untouched,
nineteen dev-only tar findings, each with its decision), tests/vex.test.py, tests/container_reproducible.test.py,
tests/github_workflows.test.py, tests/urgent-dep-update.test.mjs, tests/app-version-consistency.test.mjs, the
editor, find-in-files, CSR and terminal-module jsdom tests, `npx vite build`, lint and the privacy scan pass.
tests/run-all.sh was not run on this branch.


## 2026-12-04 - Electron 45.6.1 under the maintainer's explicit exception to the seven-day rule (no CVE named); the Python lock re-resolved through the ordinary lane; pip 26.3 in the image

Done on 2026-12-03 between 23:10 and 24:00 UTC, on the decisions the maintainer took on the survey above.

**Electron 45.5.0 -> 45.6.1: the maintainer's explicit exception to the seven-day rule, 2026-12-04; no CVE
named.** Not the security lane: neither 45.6.0 nor 45.6.1 names an advisory, and `scripts/urgent-dep-update.cjs`
was not used (it asks for an advisory id). Published to npm 2026-12-03 14:57 UTC - **about eight hours old
at the install**, so under the lane's two-day floor as well; the release itself is of 2026-12-03 10:02 UTC.
Installed with `npm install --save-dev --save-exact --min-release-age=0` for this one spec; .npmrc keeps
`min-release-age=7`.

- What it carries over 45.5.0. 45.6.0: Chromium 156.0.8078.109 -> 156.0.8078.114 (#56062), Node.js 24.22.3 ->
  24.23.0 (#56130; an ordinary Node release of 2026-11-30, not a security one), a zstd backport (#56134), four
  fixes (`<webview>`, DevTools and dialogs using a moved `WebContentsView`'s old window, #56114; a dangling
  pointer when a shared texture is released, #56054; menu-bar access-key underlines in dark mode on Windows,
  #56044; Node timers in the renderer stopping after a reload, #56110). 45.6.1: Chromium 156.0.8078.129
  (#56144) and 109 cherry-picks from ANGLE, Chromium, Dawn, dxc, leveldb, Skia and V8 (#56151; several are
  memory-safety fixes by their own titles, one is marked `[security]`). No breaking change is listed; the type
  definitions change in one documentation comment (a privileged scheme's cross-origin option). The app uses
  none of the APIs named (no `WebContentsView`, `<webview>`, shared texture or privileged scheme).
- The checks the lane would have asked for. Publisher `electron-nightly`, as for 45.5.0; two registry
  signatures; no provenance (Electron publishes none); `npm audit signatures` ok. The tarball keeps its nine
  files and changes three: checksums.json, electron.d.ts, package.json (the version alone). **All 67 entries of
  checksums.json equal the release's SHASUMS256.txt** on GitHub, which is what the binary download is checked
  against. Lockfile: electron's own entry and the root pin alone, integrity = the registry's. The installed
  binary reports Electron 45.6.1, Chromium 156.0.8078.129, Node 24.23.0, module ABI 150, N-API 10.
- The spell-check dictionaries follow, under the same exception (the manifest must name the installed
  release): `--repin --force`, the asset uploaded 2026-12-03 08:47 UTC, 0.6 days old; a new zip digest
  (`42f29d2a…`, as GitHub reports it), each of the thirteen files byte for byte the 45.5.0 pin's
  (docs/security/spellcheck-dictionaries.md). The dictionary guard
  (tests/electron-spellcheck-dictionaries.test.mjs) insists that the manifest names the Electron release of
  package-lock.json and that release's own asset, so the 45.5.0 pin could not simply stay, although the files
  are the same; and its age rule knew the seven days and the lane's two, which an exception is neither. The
  rule now also reads one line of this file - `maintainer-exception: electron@<version>
  hunspell_dictionaries.zip sha256:<the zip's sha256> (date)`, alone on its line - and accepts a younger
  asset for exactly that release and exactly that zip; another version, or another zip of the same version,
  is not excepted, the line is not taken for the lane's record, and the test asks the rule about each of
  those cases (a young asset with no record still fails). The seven days and the lane's two are as they
  were. The record:

maintainer-exception: electron@45.6.1 hunspell_dictionaries.zip sha256:42f29d2ad0c91146310e857cc50e2eecec69928ef12f1da72d756de25bbed7f5 (2026-12-04)

- The terminal's native module. `@lydell/node-pty` 1.2.0-beta.18 is an N-API module and loads unchanged:
  tests/terminal-native-module.test.mjs (the hashes, the tar provenance guard), tests/terminal-manager.test.mjs
  and tests/run-terminal-electron.test.mjs (a real pseudo-terminal in the app on 45.6.1) pass.
- Run on 45.6.1, each with a dev server of its own (`JACARIUM_TEST_OWN_PORT`): electron-spellcheck-live and
  -menu, electron-keychain-lazy, documents-files-electron, signal-quit-electron, pdf-export-electron,
  tab-side-preview-electron, run-login-env-terminal, about-runtimes pass. tests/run-panel-electron.test.mjs had
  one check that failed now and then - "a program that prints 600,000 characters leaves at most the cap in the
  view, the newest kept" - on 45.6.1 (two runs of three) and equally on the 45.5.0 binary (one of four, the
  same test with `ELECTRON_OVERRIDE_DIST_PATH`): not this update's, and not the test's either (below).
- The packaged app was not rebuilt here: tests/packaged-app-smoke.test.mjs and
  tests/terminal-packaged-app.test.mjs skip without a build of this tree, and a build made before this change
  embeds 45.5.0. The packaged checks need `./rebuild.sh` first.

**The Python lock, the ordinary lane.** `backend/lock-requirements.sh --upgrade` after raising the direct pins
in requirements.txt: releases uploaded before 2026-11-26 00:00 UTC only (the script's cutoff, seven days
back to the start of the day), so nothing here is past the cooldown and cooldown-exceptions.txt is unchanged.
52 pins move, one is added, 113 in all.

- Direct: Flask-Compress 1.25 -> 1.26, python-dotenv 1.2.2 -> 1.2.4, boto3 1.44.3 -> 1.44.12 (botocore
  1.44.12), PyYAML 6.0.3 -> 6.0.4, beautifulsoup4 4.12.3 -> 4.15.0 (soupsieve 4.1.3), markdownify 1.2.3 ->
  1.2.4, google-api-python-client 2.199.0 -> 2.202.0, google-auth 2.62.2 -> 2.63.1, pytz 2026.5 -> 2026.6,
  selenium 4.52.0 -> 4.54.0, markdown 3.10.3 -> 3.11.4, **gunicorn 26.2.0 -> 27.0.1**, **cryptography 50.0.1
  -> 50.0.2**, and the three AI SDKs inside their major lines: openai 1.54.0 -> 1.109.1, anthropic 1.0.0 ->
  1.17.0, google-genai 2.28.0 -> 2.34.0.
- Indirect, among them four across a major version: protobuf 5.29.6 -> 7.36.2, pyarrow 25.0.1 -> 26.0.1,
  websockets 14.2 -> 17.4 (google-genai's), and gunicorn above; google-api-core 2.33.0 -> 2.44.0, pydantic
  2.14.4 with pydantic-core 2.50.5, numpy 2.5.5, onnxruntime 1.32.0, huggingface-hub 1.33.0, httpx2 /
  httpcore2 2.16.2, and the rest by a patch or a minor. New: opentelemetry-api 1.45.2 (anthropic and
  google-api-core require it now).
- **Not taken, although past the seven days: openai 3.59.0, anthropic 2.14.0, google-genai 3.6.1.** Each is a
  new major line of a provider SDK, and backend/ai_chat.py's calls cannot be exercised here without the
  providers; the maintainer's to decide. Under seven days and left: cryptography 51.0.0, lancedb 0.42.1,
  python-socketio 5.19.0 with python-engineio 4.15.2, boto3 1.44.13 and later, google-auth 2.63.2, bcrypt
  5.1.0.
- gunicorn 27 (read: 27.0.0 and 27.0.1's notes). One breaking change: a request whose `Transfer-Encoding` does
  not end with `chunked` is answered 400; and stricter parsing of header names, `Content-Length`, chunk
  framing and control characters in the path. The image runs it as before (`--worker-class gthread`, one
  worker, behind Caddy on the loopback) and no removed option is used; the start-up check below shows it
  serving through Caddy.
  The gthread fixes (kept-alive connections at a worker stop, a request arriving while a body is drained)
  apply to it.
- cryptography 50.0.2: the wheels are built with OpenSSL 4.0.3 (50.0.1: 4.0.2), abi3t wheels, PyO3 0.29.2; no
  API change. 51.0.0 (2026-12-01: OpenSSL 4.1.1, DSA deprecated, stricter X.509 parsing) waits for its seven
  days.
- `scripts/verify-pypi-release.py` over the 52 (and pip): every release is older than seven days (the
  youngest 8 days), **no change of author, maintainer or Trusted Publisher, no provenance lost, every digest
  equals the index**. It exits with flags for 33 of them, all of two kinds: counts of network / environment /
  subprocess / eval / ctypes use rising in changed source files (large for the SDKs and for websockets, which
  span many releases; filelock and fsspec gain ctypes calls for Windows file handling), and dependency ranges
  that moved (protobuf, typing-extensions, grpcio, opentelemetry-api); pyarrow changed its build backend to
  scikit-build-core. None was followed further than its file list.
- OSV over the new lock (113 packages): no finding.
- Tested in a venv made for this checkout (Python 3.14, pip with `--uploaded-prior-to=P7D`, the lock as
  constraints, as rebuild.sh does; `pip check` clean): **all 93 tests/*.test.py pass**, among them
  anthropic_sdk_params, ai_chat_gemini, requirements_lock_consistency, cooldown_exceptions and
  container_reproducible. Not covered: the frozen (PyInstaller) backend of the desktop app was not rebuilt -
  backend_worker_processes and bundled_python_version skip their frozen parts - and protobuf 7, pyarrow 26
  and the new opentelemetry-api are exactly what a frozen build has to collect. `./rebuild.sh` and the
  packaged checks cover that.

**pip in the image 26.2.1 -> 26.3** (2026-11-02, 31 days old; provenance from pypa/pip's release workflow, as
26.2.1): deploy/Containerfile's pin and docs/security/reproducible-builds.md.

**Built and scanned.** `podman build --no-cache --platform linux/arm64 --format docker -f
deploy/Containerfile` (one architecture: the change is in the Python packages, which the image installs from the
lock) succeeds; the image has pip 26.3, gunicorn 27.0.1, cryptography 50.0.2, protobuf 7.36.2, pyarrow 26.0.1
and `pip check` is clean. The release gate on the saved image - Grype 0.121.0, the database of 2026-12-03 06:27
UTC, `--vex vex/jacarium-4.5.4.openvex.json --ignore-states not-fixed,wont-fix --fail-on high` - **passes, exit
0, "No vulnerabilities found"**. Started once with no port published and asked from inside: "Starting gunicorn
27.0.1", the front page and `/api/version` answer 200 through Caddy, and a POST with `Transfer-Encoding:
chunked` through Caddy reaches the application (its own 403, not gunicorn's 400). linux/amd64 was not rebuilt
for this change.

Also run: tests/npm-audit-clean.test.mjs, tests/vex.test.py, tests/github_workflows.test.py,
tests/urgent-dep-update.test.mjs, tests/app-version-consistency.test.mjs, lint and the privacy scan pass.
Two tests were corrected with this change, neither in what it guards. In
tests/electron-spellcheck-dictionaries.test.mjs, "setUp runs first thing in whenReady" failed on main: since
the Ctrl+C fix electron/main.cjs has an earlier `app.whenReady().then(` (the signal handlers, registered once
Electron has installed its own), and the check read from the first one. It now reads the handler that calls
`spellcheck.setUp(`, asserts that only comments and the `try {` come before the call, and that no other ready
handler opens a window or touches a session. In tests/run-panel-electron.test.mjs the check on a program that
prints 600,000 characters now waits for the program's last line in the view (up to 10 s) before it reads it.
That wait showed the failures were no race: the line never came. The cause was in electron/run-manager.cjs -
the batch of output on its way to the window is capped (256 KiB per 60 ms), and a full batch refused new text
where the buffer and the window's own notice ("the first N characters are not kept") drop the oldest; a
program that printed more than one batch within one interval and ended lost its last lines in the window,
while the main process kept them. The batch now drops its oldest text, counted as before;
tests/run-manager.test.mjs asks for the last line in what the window is sent (two cases, both failing on the
old code), and the Electron suite passed six runs of six afterwards. tests/run-all.sh was not run on this
branch.

## 2026-12-04 - @codemirror/view back to 6.43.15 (pinned exactly): 6.44.0 - 6.44.2 delete a line break when the browser inserts text with one at the end of a long file

Nothing is installed past a rule here: an ordinary update of the 2026-12-03 round is taken back, before any
release carried it (4.5.4 ships 6.43.15).

**What failed.** The full suite on main, tests/documents-files-buffers-electron.test.mjs: "Save All writes them
all, and the buffers are released". The buffers were written and released; the files on disk were one character
short. The character was lost in the editor, before any save: the test types `"\nedited"` at the end of four
60,000-line files with Playwright's `insertText` (the browser inserts the text itself, as it does for an input
method or dictation - not the Enter key and not a paste, which CodeMirror handles as commands), and each
editor then held the text without the line break in front of the first drawn line (between lines 59,962 and
59,963: some 38 lines above the caret).

**The cause is upstream.** @codemirror/view 6.44.0 rewrote how changes are read back from the DOM
(`DOMReader.readRange`, `domBoundsFor` in place of `domBoundsAround`). When the browser's insertion adds a line
element, the whole drawn range is read back, and the replaced range then starts at `viewport.from - 1` while
the text read starts at `viewport.from`: the transaction is `{ from: viewport.from - 1, to: end, insert: the
drawn lines }`. A document short enough to be drawn from its first line is not affected, nor is an insertion
in the middle of a long one, text without a line break, or the Enter key. Reproduced with a bare editor
(`new EditorView` with a 60,000-line document and a fixed height, no extension of Jacarium's) in Electron
45.6.1; with 6.43.15 in the same app the text is exact. Electron 45.6.1 and the run-code-blocks change, the
other two changes since the last passing suite, were present in both runs. 6.44.2 is the newest release (no
fixed version exists on 2026-12-04).

**The change.** package.json names `"@codemirror/view": "6.43.15"` - exactly, so that a range does not move it
again; package-lock.json's entry is the one main had before the round (same tarball digest, the same four
dependencies; `npm install --package-lock-only` leaves the lock as written). @codemirror/commands 6.11.2 and
@codemirror/search 6.7.3 stay: they ask for view ^6.27.0 and ^6.37.0. .github/dependabot.yml ignores exactly
6.44.0, 6.44.1 and 6.44.2 for this package, so the next release is proposed as usual.

**The guard.** The same test now has a check of its own for it, before Save All: "text with a line break
inserted by the browser at the end of a large file leaves every other character alone" - it fails on 6.44.2
and passes on 6.43.15. A later @codemirror/view is taken when that check passes with it (and the pin goes back
to a range then).


## 2026-12-05 - tar: one more advisory (GHSA-9239-v992-p74f), decided like the eighteen; nothing to install

One more of node-tar's advisories of 2026-11-28 reached the reviewed advisory database on 2026-12-05 (00:16 UTC),
and tests/npm-audit-clean.test.mjs fails on it: tar 7.5.24, dev only, package-lock.json (`npm audit` high;
`--omit=dev` 0), through electron-builder > app-builder-lib and node-gyp.

**No fix to take.** Fixed in tar 8.0.0 alone; 7.5.24 is the last 7.x, and app-builder-lib 26.18.0 and node-gyp
still ask for `^7.5` - the reasons of the 2026-12-01 and 2026-12-02 entries stand. So this is a decision, under
the maintainer's standing decision of 2026-12-02 for dev-only tar findings, approved for 4.6.1.

| id | code path | precondition | reachable? | decision |
|---|---|---|---|---|
| GHSA-9239-v992-p74f (CVE-2026-140229) | the parser's decompression-ratio check runs on the decompressor's `data` event, after zlib has inflated the chunk (zstd is sniffed from the magic bytes, brotli by option), and input after the end-of-archive marker is buffered without being drained | a crafted compressed archive (65 kB of zstd is enough for 2 GiB), or a producer that keeps writing after the end marker | no: the extract() that runs here reads electron-builder's toolset archives, sha256 pinned and checked before extraction | not_affected, cannot be controlled by adversary |

It sits on the path the build does use - app-builder-lib's `tar.extract({ file, cwd, strip: 1 })` - so, as with
GHSA-9hmx-4f52-v64x, what keeps it out is only where the archives come from; that is what `tarProvenanceGuard`
checks on every run, and nothing this one needs is outside it: no guard change.

**The documents.** vex/decisions.yaml: the decision (`pkg:npm/tar@7.5.24`, releases from 4.6.0 - the version
package.json carries - `decided_on: 2026-12-05`). vex/jacarium-4.6.0.openvex.json is regenerated with its own
timestamp (80 -> 81 statements) so that it equals a fresh generation; the copy attached to the v4.6.0 release
is the one of the release. osv-scanner.toml is regenerated: 21 entries (tar's twenty, minimatch's one).

**Checked.** tests/npm-audit-clean.test.mjs excepts nineteen high findings for tar now, each printed, the guard
passing; tests/vex.test.py's drift test holds the file and the decisions together. The pinned osv-scanner was
not run on this machine.


## 2026-12-05 - minimatch 11.0.10 through the security lane (GHSA-3924-r96c-gp9w, low)

**minimatch 11.0.8 -> 11.0.10** (dev only: ESLint, @eslint/config-array, electron-builder's app-builder-lib;
`npm ls minimatch --omit=dev` is empty). GHSA-3924-r96c-gp9w (CVE-2026-141514, low; reviewed 2026-12-04): a
`__proto__` key in the options given to `minimatch()` poisons the shared matcher cache; 11.0.6 - 11.0.9, fixed
in 11.0.10. Published 2026-11-30 19:39 UTC - 4.3 days old at the check, so this is the security lane (two days),
approved by the maintainer for 4.6.1. Nothing here builds minimatch options from untrusted JSON; the update is
taken because it exists, not because the finding was reachable.

**Checked** (`scripts/urgent-dep-update.cjs minimatch@11.0.10 --reason GHSA-3924-r96c-gp9w --dry-run --diff`):
the same publisher as 11.0.8 (GitHub Actions, trusted publishing, approver isaacs); one registry signature;
SLSA provenance for `https://github.com/isaacs/minimatch`, `refs/tags/v11.0.10`, commit
`07a8e3dd983528cea7f9d7b47757f0e0edd17bc6`, `.github/workflows/release.yml`, a GitHub-hosted runner, its subject
digest equal to the tarball's sha512 in the lock. Against 11.0.8: 8 files changed, none added or removed -
`dist/{commonjs,esm}/index.js` (the options copy has no prototype, the no-options call takes the same cache
key path, a `{lo..hi}` range inside a repeating or negated extglob is brace-expanded instead of matched as one
range; coverage comments), their maps, README.md and package.json (the test runner; the same two dependencies,
the same `engines`, no install script). No red flag.

**The change.** The override moves by its exact value: `"minimatch@>=9.0.0": "11.0.10"`. The script itself was
not used for the install: it writes a blanket `"minimatch"` override, which also replaced the 3.1.5 and 5.1.9
copies glob 7, dir-compare and filelist read (reverted). Instead: the override edited, then
`npm install --min-release-age=0`; the lock differs in the one `node_modules/minimatch` entry (version, URL,
integrity) and nothing else, and `.npmrc` still says `min-release-age=7`. tests/npm-audit-clean.test.mjs
asserts 11.0.10. No VEX statement: the advisory no longer matches the lock.


## 2026-12-05 - glob 7.2.3 (GHSA-c6wh-w8c3-cv3g, moderate): a decision, nothing to install

GHSA-c6wh-w8c3-cv3g (CVE-2026-144291, moderate; reviewed 2026-12-04) names every glob up to 14.0.5 and is fixed
in 14.0.6 alone. The lock holds one copy, glob 7.2.3, dev only (`npm ls glob --omit=dev` is empty):
electron-builder > app-builder-lib > @electron/asar 3.4.1, and electron-builder-squirrel-windows >
electron-winstaller 5.4.0 > temp 0.9.4 > rimraf 2.6.3. Both ask for glob 7; there is no fixed 7.x. A moderate
in the dev tree does not fail the audit gate (it is listed); OSV-Scanner reads the lock and reports it, so it
gets a decision, as minimatch's GHSA-g3hv-75wg-m249 did. No code guard: the gate asks for one for a high or
critical finding only.

**The finding.** With the `ignore` option, glob 9 and later paste the resolved `root` / `cwd` into an absolute
ignore pattern and parse the result as a glob again; braces in that path are expanded and the rule no longer
matches the real path. It needs an absolute ignore pattern and a root or working directory with braces.

**Read in node_modules.** rimraf 2.6.3 calls glob with `{ nosort: true, silent: true }` unless its caller gives
glob options, and temp gives none (`{ maxBusyTries: 6 }`). @electron/asar's `crawl()` passes `globOptions` to
glob, but only `createPackage()` / `createPackageWithOptions()` reach it; app-builder-lib 26.18.0 uses
`createPackageFromStreams()` (out/asar/asarUtil.js), which does not crawl. So nothing passes `ignore`. glob
7.2.3's own code (common.js, `ignoreMap`) compiles an ignore pattern as it is given - there is no `slashRoot`;
the advisory's author tested 14.0.4 and says earlier versions were not checked.

**The documents.** vex/decisions.yaml: not_affected, `vulnerable_code_not_in_execute_path`,
`pkg:npm/glob@7.2.3`, releases from 4.6.0. vex/jacarium-4.6.0.openvex.json regenerated (81 -> 82 statements),
osv-scanner.toml regenerated (22 entries). The decision is bound to the version: another glob in the lock
drops the entry and the scanner reports again.



## 2026-12-05 - the Dependabot round for 4.6.1: mermaid, eslint, and four majors (@vitejs/plugin-react 6, lucide-react 1, he 2, js-yaml 5); chart.js still waits

No advisory names any of these; they are ordinary updates, each past the seven days, taken one commit each.
`.npmrc` still says `min-release-age=7`, `npm ci` installs the lock cleanly, and `npm audit signatures` passes
(167 packages with verified attestations). `@codemirror/view` stays pinned at 6.43.15, and the Dependabot
ignore for 6.44.0 - 6.44.2 stays as it is. Node, Electron and the base image are untouched.

- **mermaid 12.3.0 -> 12.4.0** and **eslint 10.15.0 -> 10.16.0** (with @eslint/config-array 0.23.7). `@eslint/js`
  stays at 9.39.5, the newest its range allows; 10.0.1 is a major of its own and was not asked for.
- **@vitejs/plugin-react 5.2.0 -> 6.3.0** (#62). vite.config.js calls `react()` without options, which is
  unchanged; Babel leaves the dev tree with it.
- **lucide-react 0.577.0 -> 1.82.0** (#63). 1.x removed the brand icons; the app used two (Trello, Github),
  now kept in src/components/ui/icons.js with 0.577.0's own path data, so their markup is byte-identical. Of
  the 252 icons the app imports, 172 render identical markup, 56 differ in the class list alone, and 22 were
  redrawn upstream (among them Calendar, Trash, Key, Zap, Brain, Bold, CircleHelp). None renders blank.
  src/utils/runBlockButton.js reads the icon nodes from `lucide-react/icons/*` (`__iconData`).
- **he 1.2.0 -> 2.0.0** (#65). Published by trusted publishing with SLSA provenance for the upstream repository
  at refs/tags/v2.0.0, the subject digest equal to the lock's integrity. An ECMAScript module with named
  exports alone: the HTML Entities tool imports `{ decode, encode }`. Compared with 1.2.0 over 34,828 inputs,
  `encode()` and `decode()` with the default options return the same string for every one.
  tests/html-entities-tool.test.mjs.
- **js-yaml 4.3.2 -> 5.5.0** (#64). No npm provenance (4.3.2 had none either; the same publisher). Checked by
  hand instead: the tag 5.5.0 is the commit the registry record names, the 42 sources embedded in each of the
  four source maps are byte-identical to `src/` at that commit, bin / LICENSE / README / package.json are
  identical, there is no install script, and the bundles reach for no fs, network, child_process, eval or
  process.env. The bundles themselves were not rebuilt from source, and the tag's commit is not signed.
  js-yaml 5 is a new implementation: no default export, `load()` reads the YAML 1.2 core schema alone, an
  empty stream and a complex key throw, `!!set` is a Set, the browser build moved to
  `dist/browser/js-yaml.umd.min.js`, and the dumper's `noCompatMode` is gone. src/utils/yamlText.js gives the
  two converter tools a schema that reads what 4 read; the Diagnostics frame's one `dump()` call names the
  core schema with the timestamp and merge tags in place of `noCompatMode`. Compared with 4.3.2 over 516 texts
  and 1113 values: reading is the same except where 4 was wrong (a year below 100, an impossible date rolled
  forward, a lone `!` tag, `!!null ""`). **Writing is the same values in js-yaml 5's text**: a string that
  starts with `-`, `?` or `:` and is safe plain is no longer quoted (`- --port=8080`, not `- '--port=8080'`),
  a long string without a space is written on its line instead of under `>-` (the tool), `1e+21` is
  `1.e+21`, a whitespace-only string is double-quoted. Everything written reads back to the value it came
  from. tests/yaml-text.test.mjs; its expectations pass unchanged against 4.3.2. electron-builder keeps its
  own js-yaml 4.3.2 in the dev tree.
- **chart.js 4.6.2** (#61): still held at 4.6.1. `https://registry.npmjs.org/-/npm/v1/attestations/chart.js@4.6.2`
  answered 404 again on 2026-12-05 while the registry record names an attestation (4.6.1's answers 200), and
  with 4.6.2 installed `npm audit signatures` fails. Nothing ignores it in dependabot.yml; the pull request
  stays open until the attestation can be fetched.

## 2026-12-07 - lucide-react 1.83.0 (half of #66); Node.js 26.14.0 is hours short of the seven days and waits; chart.js still waits

- **lucide-react 1.82.0 -> 1.83.0** (#66). An ordinary update, no advisory. Published 2026-11-28 06:13 UTC,
  nine days old. SLSA provenance for `https://github.com/lucide-icons/lucide` at refs/heads/main (commit
  `4bf621064bed45d114ba31435b85760513830d1c`, `.github/workflows/ci.yml`, a GitHub-hosted runner), the subject
  digest equal to the lock's integrity; `npm audit signatures` passes (167 packages with verified
  attestations). All 254 names the app imports are exported; the 253 icons render markup byte-identical to
  1.82.0's (the 254th is `createLucideIcon`), and `lucide-react/icons/play` and `/square`, which
  src/utils/runBlockButton.js reads, are unchanged. 1.84.0 (2026-11-29) is past the seven days too; it was not
  what the pull request proposed.
- **chart.js 4.6.2** (the other half of #66): still held at 4.6.1, for the reason given on 2026-12-05.
- **Node.js 26.14.0**: not taken yet. The release was published on 2026-11-30 at 23:07 UTC (the GitHub
  release; nodejs.org's SHASUMS256.txt is of 23:00 UTC), so its seven days end on 2026-12-07 at 23:07 UTC, and
  the official image `docker.io/library/node:26.14.0-bookworm-slim` was pushed on 2026-12-01 at 02:42 UTC, so
  its seven days end on 2026-12-08 at 02:42 UTC. Checked on 2026-12-07 at 00:34 UTC: six days and one hour,
  and five days and twenty-two hours. It is not a security release, so nothing puts it in the security lane.
  `.nvmrc` and deploy/Containerfile stay at 26.13.1. For the bump: the manifest-list digest on that day is
  `sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c` (amd64 `sha256:6e51a111…`, arm64
  `sha256:c082ec65…`); it is to be read again then, since the tag of 26.13.1 was pushed again on 2026-11-24.

## 2026-12-08 - Node.js 26.14.0 (supersedes #60)

- **Node.js 26.13.1 -> 26.14.0** (`.nvmrc`, `deploy/Containerfile`). An ordinary LTS release, no advisory. The
  release is of 2026-11-30 23:07 UTC and the official image `docker.io/library/node:26.14.0-bookworm-slim` of
  2026-12-01 02:42 UTC; both are past the seven days when taken (2026-12-08 05:23 UTC). The manifest-list digest
  `sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c` was read again from the registry on
  2026-12-08 and equals the one recorded on 2026-12-07. #60 (26.13.1 -> a different pin) is superseded.


## 2026-12-08 - tar: two more advisories (GHSA-5qxq-cgm8-6j7r, GHSA-343g-5v7x-x325), decided like the nineteen; nothing to install

Two more of node-tar's advisories of 2026-11-28 reached the reviewed advisory database on 2026-12-07, and
tests/npm-audit-clean.test.mjs fails on them: tar 7.5.24, dev only, package-lock.json (`npm audit` high for
both; `--omit=dev` 0), through electron-builder > app-builder-lib and node-gyp.

**No fix to take.** Both are fixed in tar 8.0.0 alone, by one commit (73b352e0, "limit the work that a small
archive can cause": an entry whose linkpath has more segments than `maxDepth`, or a path or linkpath longer
than 32768 characters, is refused, and the reservations are deduplicated); no 7.x carries it. 7.5.24 is the
last 7.x release (the registry lists nothing after it; the newest is 8.1.5), and the newest node-gyp (13.1.0)
and app-builder-lib (26.18.0) still ask for `^7.5.7` - the reasons of the 2026-12-01 and 2026-12-02 entries
stand. So these are decisions, under the maintainer's standing decision of 2026-12-02 for dev-only tar
findings.

Both describe the defect of GHSA-xm6h-2993-3ch9 (decided on 2026-12-02), reported twice more: read in the
installed tar 7.5.24, `Unpack` puts `entry.linkpath` into the paths it reserves, `PathReservations.reserve()`
expands each path into every parent prefix (`getDirs`, a `join` per segment), and the depth check in
`unpack.js` counts the segments of `entry.path` alone.

| id | code path | precondition | reachable? | decision |
|---|---|---|---|---|
| GHSA-5qxq-cgm8-6j7r (CVE-2026-140119) | async extract on POSIX (`extract({ file })`, the `Unpack` stream): the path reservations expand a symlink or hardlink entry's linkpath into every parent directory, quadratic in time and memory; `maxDepth` covers the entry's path alone. Not with `sync: true`, not on Windows | a crafted archive with a very deep relative linkpath (26 kB is enough; heap exhaustion, the process aborts) | no: the extract() that runs here reads electron-builder's toolset archives, sha256 pinned and checked before extraction | not_affected, cannot be controlled by adversary |
| GHSA-343g-5v7x-x325 (CVE-2026-140118) | the same code: the reservation of an async extraction (`tar.x`, `tar.extract`, `new Unpack()`) runs over a linkpath that has no depth or length limit; the event loop is blocked, then the heap is exhausted | a crafted archive with a very deep link target (42 kB in the report) | no, as above | not_affected, cannot be controlled by adversary |

Both sit on the path the build does use - app-builder-lib's `tar.extract({ file, cwd, strip: 1 })`, asynchronous,
on macOS and Linux - so, as with GHSA-xm6h-2993-3ch9, what keeps them out is only where the archives come
from; that is what `tarProvenanceGuard` checks on every run, and nothing these two need is outside it: no
guard change. The mitigation the first advisory names, `sync: true`, is not one to take here: the callers are
not this project's code, and the synchronous stream is what GHSA-25mm-r35j-6hgm is about.

**The documents.** vex/decisions.yaml: the two decisions (`pkg:npm/tar@7.5.24`, releases from 4.9.0 - the
version package.json carries - `decided_on: 2026-12-08`). vex/jacarium-4.9.0.openvex.json is regenerated with
its own timestamp (82 -> 84 statements) so that it equals a fresh generation; the copy attached to the v4.9.0
release is the one of the release. osv-scanner.toml is regenerated: 24 entries (tar's twenty-two, minimatch's
one, glob's one).

**Checked.** tests/npm-audit-clean.test.mjs excepts twenty-one high findings for tar now, each printed, the
guard passing; tests/vex.test.py's drift test holds the file and the decisions together. The pinned
osv-scanner was not run on this machine.


## 2026-12-08 - libzstd (CVE-2026-124851): nothing taken, the erratum is under the lane's two days; the fixed build is served and verified

The 4.10.0 release gate (Grype 0.121.0, the database built 2026-12-08 06:21 UTC) fails on both architectures on
**libzstd 1.5.5-1.el9** (CVE-2026-124851, High; fixed in 1.5.5-1.el9_9.1). The CVE has been on the watch list
since the survey of 2026-12-03 ("Affected", no erratum for RHEL 9 then); the erratum came out last night, which
is what turned the finding from `not-fixed` into a gating one. Checked at 09:50 UTC; deploy/Containerfile is
unchanged and no VEX decision is written.

**The erratum** (`scripts/verify-rpm-update.sh --cve CVE-2026-124851 libzstd-1.5.5-1.el9_9.1`):

    == CVE-2026-124851: public 2026-11-21T12:00:00Z severity Important
       Red Hat Enterprise Linux 9: RHSA-2026:109348 2026-12-07T00:00:00Z zstd-0:1.5.5-1.el9_9.1
    == RHSA-2026:109348: Red Hat Security Advisory: zstd security update
       released 2026-12-07T22:38:33+00:00 severity Important cves CVE-2026-124851
       age 0.5 days
       fixed: libzstd-1.5.5-1.el9_9.1: aarch64, i686, ppc64le, s390x, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1796160797@sha256:8f9823218c47955ba8bb32eb9840a3c0ee5c95a026f301cc96d041afa9fec411: microdnf upgrade libzstd
       libzstd-1.5.5-1.el9_9.1.x86_64: signature RSA/SHA256, Fri Dec  4 10:29:04 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Mon Nov 30 16:27:09 2026, source zstd-1.5.5-1.el9_9.1.src.rpm
    RED FLAG: RHSA-2026:109348 is 0.5 days old, younger than the lane's 2 days (under that only on the maintainer's explicit decision)
    1 red flag(s): read them before raising the package in deploy/Containerfile

- **RHSA-2026:109348**, zstd, Important, CVE-2026-124851 alone, released **2026-12-07 22:38:33 UTC - 0.5 days
  old**; two days old on **2026-12-09 22:38:33 UTC**. The age is the verifier's one red flag. Everything else
  holds: libzstd-1.5.5-1.el9_9.1 is among the erratum's fixed packages, `microdnf upgrade` in the pinned base
  (9.9-1796160797) installs exactly that build, signed RSA/SHA256 by Red Hat's release key (199e2f91fd431d51),
  vendor Red Hat, Inc., built 2026-11-30, source zstd-1.5.5-1.el9_9.1.src.rpm.
- Unlike krb5 and rpm on 2026-11-16, the UBI repositories do serve it, for both architectures:
  `microdnf repoquery libzstd` inside the pinned base lists libzstd-1.5.5-1.el9_9.1 for aarch64 (linux/arm64)
  and for x86_64 (linux/amd64), and `microdnf upgrade libzstd-1.5.5-1.el9_9.1` replaces 1.5.5-1.el9 with it from
  ubi-9-baseos-rpms in both, that package alone. 9.9-1796160797 is still the newest ubi9-minimal tag (the
  registry's tag list, 2026-12-08), so no base image carries the build yet.
- So from the time above the lane can raise it with `SECURITY_LANE_EVRS="libzstd-1.5.5-1.el9_9.1"` and no force;
  before it, only on the maintainer's explicit exception (as for json-glib on 2026-12-02).

**Is the flaw reachable in the image?** Yes, in principle - which is why no `not_affected` decision is proposed.
CVE-2026-124851 (CWE-125; zstd 1.5.1 - 1.5.7) is in streaming decompression: after the output buffer wraps, the
expired frame history is not invalidated, so crafted compressed input with malformed offsets makes the
decompressor copy the contents of an internal buffer (64 KiB by default: uninitialized memory, or literals of
earlier decompressions in the same context) into its output. It needs someone who supplies the compressed data
and sees what comes out. What links the system libzstd in the image (every ELF file under /usr and /opt read
for `libzstd.so.1`; the arm64 build):

- **Python 3.14's own `compression.zstd`** (`_zstd.cpython-314-*.so`, python3.14-libs; it reports zstd 1.5.5).
  This is the one that matters: urllib3 2.8.0 (so requests 2.34.2) advertises `Accept-Encoding: zstd` on
  Python 3.14 and decodes such a response with a streaming `ZstdDecompressor`. The backend makes outbound
  requests to addresses an account names - `/api/fetch-url` and `/api/workflow/http-request`
  (backend/url_fetch.py), the Jira proxy, a custom AI endpoint - and hands the decoded body back to that
  account. A signed-in user who points one of them at a server of their own that answers with a crafted zstd
  body is the attacker the CVE describes (CVSS PR:L, AC:H): what could come back is uninitialized memory of the
  gunicorn worker. urllib3 makes a new decompressor per response, so another response's literals are not in
  the same context; whether the worker's heap gives up anything of another account was not tried. With
  JACARIUM_AUTH_MODE=none anyone who reaches the port can ask. Flask-Compress 1.26 only compresses with it
  (its one `zstd.decompress` is a test helper).
- librpm / librpmio (rpm-libs), libsolvext (libsolv), libarchive: the package tooling, run by microdnf while the
  image is built, on Red Hat's repositories, and never after (the json-glib entry of 2026-12-02).
- libsystemd (journal compression; nothing in the container reads a journal) and libgnutls (TLS certificate
  compression; nothing the application runs uses GnuTLS - Python, Node.js and ssh use OpenSSL, Caddy is Go).

Not the RPM, and not what Grype reports, but seen in the same read and inside the upstream range: Pillow
13.0.0's wheel carries its own libzstd 1.5.7 (for libtiff; no Jacarium module imports PIL - the entry of
2026-10-26), pyarrow 26.0.1 and the nodejs.org Node.js 26.14.0 binary have zstd compiled in (Node reports
1.5.7). None of them changes with the RPM, and none was examined further here; they are to be followed through
their own releases.

**Tried, not committed** (2026-12-08, the worktree at f0ecd0e2 with the list given on the command line and
nothing else changed): `podman build --no-cache --platform linux/arm64 --format docker --build-arg
SECURITY_LANE_EVRS="libzstd-1.5.5-1.el9_9.1" -f deploy/Containerfile`. microdnf replaces libzstd 1.5.5-1.el9
with 1.5.5-1.el9_9.1 from ubi-9-baseos-rpms and nothing else, the `rpm -q` assert passes, `rpm -q libzstd` in
the finished image answers libzstd-1.5.5-1.el9_9.1.aarch64, and Python there reports zstd 1.5.5 still (the
fix is a backport). The release gate on the saved image - `--vex vex/jacarium-4.10.0.openvex.json
--ignore-states not-fixed,wont-fix --fail-on high`, the 4.10.0 document as prepared - exits 0: "No
vulnerabilities found". linux/amd64 was not built; the repositories serve the build for it (above).

**The options** (the maintainer's decision; none is taken here):

1. The maintainer's explicit exception to the two days for libzstd 1.5.5-1.el9_9.1 (as for json-glib on
   2026-12-02): the build is Red Hat's, signed, served on both architectures and tried above; only the
   erratum's age is short, and the flaw has a path in the running backend. The change is the one line
   `ARG SECURITY_LANE_EVRS="libzstd-1.5.5-1.el9_9.1"` in deploy/Containerfile with the exception named in the
   comment above it, and an entry here; tests/container_reproducible.test.py accepts the list as it is.
2. Wait: the same line through the lane, without an exception, from 2026-12-09 22:38:33 UTC (after a clean
   verifier run), or a base image that carries the build if one is out by then. 4.10.0 waits until then.
3. Release 4.10.0 with the finding: not possible as the gate stands, and a `not_affected` statement would not
   be true to what the backend does.


## 2026-12-08 - libzstd 1.5.5-1.el9_9.1 through the lane under the maintainer's explicit exception to the two-day floor (RHSA-2026:109348)

**The exception.** The maintainer's explicit exception to the lane's two-day floor, 2026-12-08, for libzstd
1.5.5-1.el9_9.1 alone (RHSA-2026:109348, Important, CVE-2026-124851) - option 1 of the entry above - so that
4.10.0 carries the fix: the flaw has a path in the running backend (Python 3.14's `compression.zstd` behind
urllib3's response decoding, for requests to addresses an account names), so there is no `not_affected`
statement to make instead. The erratum was released 2026-12-07 22:38:33 UTC and was 0.5 days old at the change
(two days on 2026-12-09 22:38:33 UTC).

**The checks** are those of the entry above (`scripts/verify-rpm-update.sh --cve CVE-2026-124851
libzstd-1.5.5-1.el9_9.1`, 09:50 UTC): one red flag, the age - what the exception is for. Everything else
holds: the build is in the erratum's fixed list; `microdnf upgrade` in the pinned base (9.9-1796160797) installs
exactly 1.5.5-1.el9_9.1; signed RSA/SHA256 by Red Hat's release key (199e2f91fd431d51), vendor Red Hat, Inc.,
built 2026-11-30, source zstd-1.5.5-1.el9_9.1.src.rpm; the repositories serve it for x86_64 and aarch64.

**The change.** deploy/Containerfile: `SECURITY_LANE_EVRS="libzstd-1.5.5-1.el9_9.1"` - the lane's own
mechanism, so microdnf upgrades to exactly that build and `rpm -q` asserts it; the exception is in the comment
above the line. Nothing else is raised: the base has libzstd 1.5.5-1.el9, and the upgrade touches that package
alone. `LANE_BASE_EVRS` and `UTIL_LINUX_MIN` are unchanged. tests/container_reproducible.test.py: the label
names the build (the check itself already accepted a list). The list is to be emptied again by the base image
that carries the build (libzstd then moves to `LANE_BASE_EVRS`, like the earlier lane builds).

**Built and scanned.** With this list as a build argument, linux/arm64 (the entry above): libzstd alone is
replaced, the assert passes, the 4.10.0 gate exits 0. The images of both architectures from this commit are
built and scanned with the release; not done at the time of this entry. The copies of zstd that are not the RPM
(Pillow's wheel, pyarrow, the Node.js binary) are as the entry above leaves them.

## 2026-12-10 - the round after 4.10.0: nine npm updates and the Python lock through the ordinary lane; Go 1.27.5, Node.js 26.15.0 and the base image that carries libzstd wait; chart.js still waits

Checked from 00:12 UTC (the seven-day line: 2026-12-03 00:12 UTC; the lane's two-day line: 2026-12-08 00:12
UTC). Nothing here went through the security lane: every version taken is older than seven days, counted to
the hour from its publish time. `.npmrc` still says `min-release-age=7` and every install ran under it. One
commit per update.

**npm, taken.** The registry record of each was compared with the version it replaces: the same publisher,
the registry signatures, no install script, no dependency added; where a provenance attestation exists, the
same repository and workflow as before and a subject digest equal to the lock's integrity.

- **dompurify 3.5.0 -> 3.5.1** (2026-12-02 11:06 UTC; the same publishing account, no provenance, as before).
  The HTML sanitiser, so its notes were read first. No advisory (OSV lists none for 3.5.0). Fixes for
  `WHOLE_DOCUMENT` (a `body` holding only text and a comment was dropped; a forbidden `html` threw) and for
  a `body` / `html` DOM node given as input, a hardening of `IN_PLACE` with `<selectedcontent>`, and the
  `RETURN_DOM` types gain `null`. Two behaviour changes: a forbidden root of a DOM-node input no longer
  throws, and a node named `BODY` / `HTML` outside the HTML namespace is removed. The app uses none of
  `WHOLE_DOCUMENT`, `RETURN_DOM`, `RETURN_DOM_FRAGMENT`, `IN_PLACE` or `SAFE_FOR_TEMPLATES` and passes strings
  at every call site, so none of the changed paths is reached and no VEX statement is needed. mermaid uses
  the same copy (`dompurify ^3.4.17`).
- **mermaid 12.4.0 -> 12.4.1** (2026-12-01 15:51 UTC; provenance, mermaid-js/mermaid `release.yml`): state,
  flowchart, ER and class diagrams no longer hang when a container is nested inside itself.
- **marked 18.3.0 -> 18.4.0** (2026-11-30 17:06 UTC; provenance, markedjs/marked): parsing fixes (lazy
  continuation after a list item, zero-padded ordered lists, a backtick in a fence's info string, strong
  after a word, setext headings). 18.4.1 (2026-12-08) is inside its seven days.
- **vite 8.4.0 -> 8.4.1** (2026-12-02 03:26 UTC) and **@vitejs/plugin-react 6.3.0 -> 6.3.1** (2026-12-02 07:43
  UTC), one commit, both with provenance from their own repositories. vite raises postcss 8.5.33 -> 8.5.34
  (2026-11-27, provenance at its tag), which raises source-map-js 1.2.2 -> 1.3.0 (2026-11-29, the same
  publisher, no provenance, as before); rolldown stays at 1.3.4. No package is added to the lock and none
  leaves it. vite 8.4.2 (2026-12-08) is inside its seven days.
- **@lezer/markdown 1.8.2 -> 1.8.3** (2026-11-30 07:17 UTC; the same publishing account, no provenance, as
  before). Its source diff was read: escaped backslashes in `<>` link targets, list items that start with a
  blank line, and the table delimiter expression rewritten so that it no longer matches in exponential time
  (no advisory id).
- **lucide-react 1.83.0 -> 1.86.0** (2026-12-02 06:14 UTC; provenance, lucide-icons/lucide `ci.yml`, commit
  `7541cdc742308767a270f9e3741d2f9d2a0661da`). Checked as on 2026-12-07: all 260 names the app imports are
  exported, none renders blank, and `lucide-react/icons/play` and `/square` (src/utils/runBlockButton.js) are
  unchanged. 248 of the 259 icons render markup byte-identical to 1.83.0's. Eleven differ: **Link and Unlink
  were redrawn upstream** (two hooks; Link has a bar through them, Unlink four ticks around them) - the one
  change a user sees; Link2 gains a second class name; BadgeCheck, Boxes, Cloud, Database, Redo2, Regex, Skull
  and Undo2 differ in path notation alone (a closing `Z` or a repeated command letter dropped, absolute arcs
  written relative: the same outline). One behaviour change in the component: an icon given children and no
  accessibility prop used to lose `aria-hidden` and now keeps it; the app gives no icon children. 1.87.0 -
  1.89.0 are inside their seven days.
- **react-colorful 5.8.2 -> 5.9.0** (2026-12-02 18:37 UTC; provenance, omgovich/react-colorful `release.yml`,
  as 5.8.2): OKLab / OKLCH pickers (new files; the app imports `HexColorPicker` alone) and a cursor fix in
  `HexColorInput`. No dependency, no script, no network or storage use in the bundle.
- **playwright-core 1.65.1 -> 1.65.2** (2026-12-01 18:46 UTC; test-only). Provenance for microsoft/playwright
  `publish_manual.yml`, but the workflow was started from `refs/heads/main` this time (1.65.1: from
  `release-1.65`), and the commit the attestation names is main's, not the tag's. The tarball was therefore
  compared with 1.65.1: `browsers.json` is identical (the browser builds on disk still fit), and besides the
  version only the bundled cross-spawn (7.0.6 -> 7.1.0, the fix for GHSA-ghv9-86vm-4v8m) and the trace
  viewer's bundle change - what the release notes say ("bump dependencies with advisories"). tests/run-all.sh
  reads the version to install from the lock, so nothing else names it.

`npm audit signatures`: 854 packages with verified registry signatures, 167 with verified attestations.
jacarium-central: nothing newer than its lock within the ranges; untouched.

**npm, not taken.**

- **chart.js 4.6.2**: still held at 4.6.1. `https://registry.npmjs.org/-/npm/v1/attestations/chart.js@4.6.2`
  answered 404 again (2026-12-10 00:12 UTC; 4.6.1's answers 200). **4.6.3** was published on 2026-12-06 18:12
  UTC and its attestation answers 200: it is seven days old on 2026-12-13 18:12 UTC and can replace the held
  version then.
- **@codemirror/view** stays pinned at 6.43.15 (2026-12-04); 6.44.2 is still the newest.
- Majors, not this round: @eslint/js 10.0.1, globals 17.15.0, concurrently 10.1.0, wait-on 9.5.1, asn1js
  4.1.0, pkijs 4.0.1.
- Inside their seven days: marked 18.4.1, vite 8.4.2, lucide-react 1.87.0 - 1.89.0, Electron 45.6.2
  (2026-12-08 23:50 UTC) and 45.7.0 (2026-12-09 16:50 UTC).

**pip, taken** (the ordinary lane): `backend/lock-requirements.sh --upgrade` after raising four direct pins;
releases uploaded before 2026-12-03 00:00 UTC only, so cooldown-exceptions.txt is unchanged. 14 pins move,
none is added or removed, 113 in all, and none crosses a major version.

- Direct: boto3 1.44.12 -> 1.44.18 (botocore 1.44.18), python-socketio 5.18.1 -> 5.19.0 (python-engineio
  4.15.2; "do not allow duplicate connections", disconnects while the connect handler runs), google-auth
  2.63.1 -> 2.63.2, lancedb 0.41.0 -> 0.42.1.
- Indirect: bcrypt 5.0.0 -> 5.1.0, httpx 0.28.1 -> 0.29.0, httpx2 and httpcore2 2.16.2 -> 2.17.0,
  google-api-core 2.44.0 -> 2.45.0, opentelemetry-api 1.45.2 -> 1.45.3, filelock 4.3.1 -> 4.3.2, soupsieve
  4.1.3 -> 4.1.4.
- The direct pins the entries of 2026-12-02 and 2026-12-03 named as waiting (cryptography 50.0.2, PyYAML
  6.0.4, markdownify 1.2.4, python-dotenv 1.2.4, pytz 2026.6, selenium 4.54.0, markdown 3.11.4,
  Flask-Compress 1.26, gunicorn 27.0.1) came in with the lock of 2026-12-04 and are still the newest of their
  major lines.
- `scripts/verify-pypi-release.py` over the 14: every release is older than seven days (the youngest, bcrypt
  5.1.0, 8.1 days), no change of author, maintainer or Trusted Publisher, no provenance lost, every digest
  equals the index. Seven exit with flags, of the two kinds seen before: counts of environment / network /
  ctypes / pattern-matching use rising in changed source files (google-auth and google-api-core gain
  universe-domain checks, filelock two ctypes calls, lancedb new embedding providers) and dependency ranges
  that moved (boto3 / botocore, httpx2 / httpcore2, optional extras of httpx and lancedb). The flagged files
  of google-auth, google-api-core and httpx were read.
- lancedb 0.42.1: a `document_chunks` table written by 0.41.0 opens under it with no metadata, and searches,
  filters, adds, deletes and updates.
- OSV over the new lock (113 packages): no finding.
- Tested in a venv made for this checkout (Python 3.14.7, pip 26.3 with `--uploaded-prior-to=P7D`, the lock
  as constraints, as rebuild.sh does; `pip check` clean): **all 106 tests/*.test.py pass**. The frozen
  (PyInstaller) backend was not rebuilt; its two tests skip their frozen parts.

**pip, not taken.** cryptography 51.0.0 (2026-12-02 00:08 UTC, past the seven days; a major: OpenSSL 4.1.1,
DSA deprecated, stricter X.509 parsing) - the maintainer's to decide. The three AI SDKs across their majors
are the entry below. Held by a dependant's range: python-dateutil 4.0.0, loguru 0.8.0, tenacity 9.2.1. Inside
their seven days: boto3 1.44.19 and later, google-auth 2.63.3, google-api-python-client 2.203.0, cryptography
51.0.1.

**Go, Caddy, Node.js: nothing taken; two security releases are inside the lane's two days.**

- **Go 1.27.5** was released on 2026-12-08: security fixes to encoding/json, mime, mime/multipart and
  net/http. The image `docker.io/library/golang:1.27.5-alpine` was pushed on 2026-12-08 19:24 UTC (manifest
  list `sha256:373193bcdbf03ded14f4fce730caddd5fd877bebf719d7829c50a75589e45c8d` on that day) - 1.2 days old at
  this check. The Go vulnerability database and OSV name no advisory for the standard library of 1.27.4 yet,
  so nothing puts it in the security lane today; once its ids are published the lane opens on 2026-12-10
  19:24 UTC, the ordinary lane on 2026-12-15 19:24 UTC. Caddy serves HTTP with that standard library, so
  this is the one to watch.
- golang.org/x/net 0.64.0 (2026-12-08) and 0.65.0 (2026-12-09), x/crypto 0.60.0 (2026-12-04) and 0.61.0
  (2026-12-09): no advisory against the pinned 0.62.0 / 0.59.0. Caddy 2.11.9 is still the newest; chi 5.5.0,
  go-jose/v4 4.1.9, klauspost/compress 1.20.5 and OpenTelemetry 1.48.0 (2026-12-03) are newer than the pins
  with no advisory against them. The pins (each raised for an advisory) stay.
- **Node.js 26.15.0**, a security release (the release of 2026-12-09 08:56 UTC; 17 CVEs, four of them High:
  CVE-2026-143941 http2, CVE-2026-143942 and CVE-2026-143943 tls, CVE-2026-143948 crypto). The official image
  `node:26.15.0-bookworm-slim` was pushed on 2026-12-09 17:53 UTC - 0.3 days old. It names advisories, so it
  is a security-lane candidate from 2026-12-11 17:53 UTC; earlier only on the maintainer's decision.
  `.nvmrc` and deploy/Containerfile stay at 26.14.0.

**The base image: two newer builds carry libzstd 1.5.5-1.el9_9.1; both are under the lane's two days.**
Red Hat's catalogue lists `ubi9-minimal:9.9-1796753429` (pushed 2026-12-08 19:39 UTC, manifest list
`sha256:d529488be6796da23a6957df54c1ba7319372de0b1e35f941626998ccdbcfa2b`) and `9.9-1796838022` (pushed
2026-12-09 19:05 UTC, `sha256:597d58634e145d840c1508f8c4997e4b3e3a946447f50ab45324ebfcc4769e69`, the current
`latest`). By the catalogue's package lists (arm64 and amd64, 111 packages each), 9.9-1796753429 differs from
the pinned 9.9-1796160797 in two packages - **libzstd 1.5.5-1.el9 -> 1.5.5-1.el9_9.1** (RHSA-2026:109348) and
glib2 2.68.4-29.el9_9.1 -> 2.68.4-29.el9_9.2 (the fix for CVE-2026-86469, Medium - the one finding of today's
scan, below) -
and 9.9-1796838022 has the same packages as 9.9-1796753429. Either would empty `SECURITY_LANE_EVRS` (libzstd
then moves to `LANE_BASE_EVRS`) and bring the glib2 fix. 9.9-1796753429 is two days old on **2026-12-10 19:39 UTC** (the lane: it
carries the erratum) and seven days on 2026-12-15 19:39 UTC; 9.9-1796838022 a day later each. Not pulled, not
built and not verified by signature here; deploy/Containerfile's base and lane lines are unchanged. The
proposal, for the maintainer: move both `FROM` lines to 9.9-1796753429 once it is past its two days, with
`SECURITY_LANE_EVRS=""` and `libzstd-1.5.5-1.el9_9.1` added to `LANE_BASE_EVRS`, after the checks of
2026-12-03 (both architectures by digest, the package diff, the RPM signatures, the image signature, the
build and the scan).

**The image and the scan.** An arm64 image built from this branch's last code commit with podman (the pinned
base; `rpm -q` in it: libzstd-1.5.5-1.el9_9.1, glib2-2.68.4-29.el9_9.1) and scanned with Grype 0.121.0
(database built 2026-12-09 06:24 UTC) the way the release gate does, with vex/jacarium-4.10.0.openvex.json and
`--ignore-states not-fixed,wont-fix`: `--fail-on high` passes; one finding in all, **glib2 CVE-2026-86469
(Medium)**, fixed in the 2.68.4-29.el9_9.2 the newer base builds carry. The database predates the Node.js
release above, so the scan does not show its CVEs yet. osv-scanner.toml and the VEX are unchanged (no
advisory is added or closed by this round). The image was removed afterwards.

**Tests.** `npm run build` and `npm run lint` pass. 68 node tests chosen for what moved (the preview, markdown,
mermaid and sanitiser tests, the icon tests, the editor, the dependency, lock, audit and privacy checks): 67
passed on the first run; tests/tab-side-preview-live.test.mjs failed one check of 166 (the phone-layout
check, chromium) while the image build was running on the same machine, and passed 166 of 166 three times
in a row afterwards. All 106 tests/*.test.py pass (above), the VEX, lock-consistency, cooldown-exception,
reproducible-container and workflow checks among them. tests/run-all.sh was not run on this branch, and no
workflow file changed.

## 2026-12-10 - the three AI SDKs across their majors: openai 3.60.0, anthropic 2.14.0, google-genai 3.6.1 (the ordinary lane; branch deps/ai-sdks-1210)

The three updates Dependabot proposed (#67, #68, #69), one commit each, on a branch of their own on top of
the round above. All three are past the seven days; nothing went through the security lane and no advisory
is involved. `backend/lock-requirements.sh` after each pin: the lock moves in that one pin each time (113
pins before and after) - httpx2, httpcore2, anyio, jiter, pydantic and truststore were already in it at
versions the new SDKs accept, and httpx stays for the packages that still use it. `pip check` is clean; OSV
has no finding for the final lock.

| Package | From | To | Uploaded (UTC) | Age at the check | Publisher |
|---|---|---|---|---|---|
| openai | 1.109.1 | 3.60.0 | 2026-11-26 07:10 | 13.7 days | the same author; now with provenance (openai/openai-python `create-releases.yml`) |
| anthropic | 1.17.0 | 2.14.0 | 2026-11-24 21:01 | 15.2 days | the same author; no provenance, as before |
| google-genai | 2.34.0 | 3.6.1 | 2026-11-18 22:18 | 21.1 days | the same author; provenance as before |

`scripts/verify-pypi-release.py` for each: no change of author or maintainer, no provenance lost, every
digest equals the index. Each exits with flags, as a jump over a major must: the dependency ranges (httpx ->
httpx2 in openai and google-genai, new optional extras) and counts of network / environment / pattern use in
hundreds of regenerated source files. Newer versions past their seven days exist (openai 3.62.2, anthropic
2.16.0, google-genai 3.7.0); the versions taken are the ones the three pull requests name.

**The call sites** are all in backend/ai_chat.py: the chat handlers (`handle_openai_chat`,
`handle_anthropic_chat`, `handle_anthropic_chat_stream`, `handle_gemini_chat`) and the model list of
`GET /api/ai/models`. Nothing else imports an SDK (the embeddings are fastembed's).

- **openai, no code change.** 2.0.0 changed the output types of the Responses API, 3.0.0 moved the SDK to
  httpx2, 3.37.0 changed the Decisions types; the backend uses chat completions and the model list alone.
  Measured with the old and the new SDK against the same loopback server: the same path, bearer token and
  body, the same typed errors, the same two retries of a 429 / 500.
- **anthropic, one line.** 2.x speaks API version 2026-10-21. On the wire the header `anthropic-version`
  changes, and **the key travels as `Authorization: Bearer` where 1.x sent `x-api-key`** - a gateway in
  front of the API (`ANTHROPIC_BASE_URL`) that reads or sets `x-api-key` has to use `Authorization`; with
  the API itself nothing is to do. That version refuses sampling parameters; the handlers already send none
  through the SDK (tests/anthropic_sdk_params.test.py). Dict messages, one credential per client and the
  stream events the handler reads are unchanged. The Vertex AI client moves with the SDK. The Bedrock path
  builds its own body for boto3 (`bedrock-2023-05-31`, with the temperature) and is left as it is: Bedrock
  takes the new version only for the newest models. The one change: the model list's own request to
  `/v1/models` (requests, not the SDK) now names `2026-10-21` as well, still with `x-api-key`, as the
  migration guide shows for requests without an SDK. The package's licence is now Apache-2.0 (was MIT);
  scripts/licences-python.py reads it from the installed package.
- **google-genai, the API version named.** 3.0.0 moved the Gemini Developer API default from `v1beta` to
  `v1`, where the `-latest` aliases and the preview models do not exist. The two API-key clients (the chat
  and the model list) are now given `http_options={'api_version': 'v1beta'}`, so requests go to the paths
  they went to before; the Vertex AI client is given no option. Moving to `v1` later is one constant
  (`GEMINI_API_VERSION`) and the maintainer's to decide. 3.x also verifies TLS against the operating
  system's trust store instead of certifi's bundle (`SSL_CERT_FILE` / `SSL_CERT_DIR` still override); a
  machine whose system store differs from certifi's bundle (a company CA installed, or a root removed) now
  decides by its own store.

**Proxies and NO_PROXY.** anthropic 2.14.0 changed what an explicit `proxy=` means: with it set, hosts in
`NO_PROXY` go through the proxy too unless the client is given `mounts={"all://host": None}`. The server
passes no `proxy=`, no `http_client` and no `mounts` to any of the three SDKs: the process environment
decides (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, which backend/settings_store.py keeps out of
the settings a user can write). So the change does not reach the server, and no code changed for it. It is
tested all the same, for all three SDKs and for the Anthropic stream, in the upper-case and the lower-case
spelling: with a proxy in the environment the request goes to the proxy and the provider sees nothing; with
the host in `NO_PROXY` as well it is reached directly and the proxy sees nothing. If a `proxy=` is ever
added to a client, the `mounts` entry has to come with it - the test would not catch that by itself, since
it only covers the environment.

**Tests.** New: tests/ai_sdk_wire.test.py runs the handlers with the installed SDKs against a server on the
loopback interface with synthetic replies - no key, no provider, an empty HOME, the proxy variables of the
caller removed. 53 checks: per SDK the request (path, API version, the header the key travels in, the
body), the reply and its finish reason, a cut-off reply, the Anthropic stream's events, the Gemini history
replay, 400 / 401 / 429 / 500 as the SDK's typed errors with the number of requests sent and without the key
in the message, the model lists, and the proxy rule above. tests/ai_chat_gemini.test.py expects the API
version on the API-key client. The Vertex AI and Bedrock paths need cloud credentials and are covered by
the fakes of the two older tests alone. No request left the machine and no real key was used.

Run in the venv of this checkout with the three SDKs installed from the lock: **all 107 tests/*.test.py
pass** (the 106 of the round above and the new one), on the commit of the last SDK; `npm run lint` and the
node tests were not run again (no JavaScript changed on this branch). Not done here: the frozen
(PyInstaller) backend was not rebuilt with the new SDKs, no container image was built from this branch, no
request was made to a real provider, and tests/run-all.sh was not run. Before a release the maintainer's
build should send one real message per configured provider - a chat, a stream and the model list - since
the loopback server answers what the SDKs' own types describe, not what the providers answer today.

## 2026-12-11 - Node.js 26.15.0 through the security lane at 2.0 days (17 CVEs, four High)

Checked from 18:07 UTC (the lane's two-day line: 2026-12-09 18:07 UTC). The candidate the entry of 2026-12-10
named: the official image was pushed on 2026-12-09 17:53:05 UTC and was pinned at about 18:10 UTC on 2026-12-11 -
past the two days by minutes; seven days on 2026-12-16 17:53 UTC.

**Node.js 26.14.0 -> 26.15.0** (`.nvmrc`, the UI stage of deploy/Containerfile; nothing else in the repository
pins the version: the build workflow reads `.nvmrc`, and CHANGELOG.md and the What's New page name 26.14.0 as
what 4.10.0 shipped). "This is a security release" (the changelog, 2026-12-09, 'Lithium' LTS). Its advisories:

- High: CVE-2026-143941 (http2: keep FileHandle alive during in-flight reads), CVE-2026-143942 (tls: reset
  authorized when renegotiating), CVE-2026-143943 (tls: handle bracketed IPv6 server identities), CVE-2026-143948
  (crypto: avoid prompts when parsing public PEM).
- Medium: CVE-2026-143884 and CVE-2026-143936 (http2), CVE-2026-143937, CVE-2026-143938, CVE-2026-143940,
  CVE-2026-143947 and CVE-2026-144277 (tls), CVE-2026-143946 (fs), CVE-2026-143949 (net), CVE-2026-144275 (http),
  CVE-2026-144276 (https), CVE-2026-144283 (tls, http, http2).
- Low: CVE-2026-123873 (permission: check heap snapshot destination).

**Provenance.** `SHASUMS256.txt`, `.asc` and `.sig` from nodejs.org/dist/v26.15.0: a good signature, made
2026-12-09 08:23:59 UTC by the EdDSA key `5BE8A3F6C8A5C01D106C0AD820B1A390B168D356`, which is in the list of
current release keys in the nodejs/node README; checked with gpg against the nodejs/release-keys keyring, the
detached and the clear-signed form both. The image `docker.io/library/node:26.15.0-bookworm-slim`, read from
the registry on 2026-12-11: manifest list
`sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f` (amd64
`sha256:da84d761a68a1237f1305159c7230fb84b9b8f9c1ad14b59be8042c853902a40`, arm64
`sha256:a0e1c1ed992a6d4cd095b532032e594cc2f8429fafc572762afcc6e30194ada0`; both built 2026-12-09 17:23 - 17:24
UTC, `NODE_VERSION=26.15.0`), the digest Docker Hub lists for the tag. The link between the two:
`/usr/local/bin/node` in the built arm64 image (sha256
`0a641ff36b2298049753e28ff4b53a89d94d2047eff914307920861278f21ce3`) is byte-identical to `bin/node` of
`node-v26.15.0-linux-arm64.tar.xz`, whose own sha256
(`9e5b85bcf94d014fa1790a3215f9d72974ad5832fa9f9b9459fa01d415fd30af`) is the one in the signed
`SHASUMS256.txt`. The amd64 binary was not compared.

**The diff, from the changelog** (the commit list of 26.15.0 was read; the source was not diffed). 17 of the
commits carry a CVE; the others:

- one of the tls fixes is marked SEMVER-MINOR (CVE-2026-143947, "harden external sessions with SNI binding"),
  which is why the release is 26.15.0 and not 26.14.1;
- "src: make permissions multi-threaded" (from the private security repository, no CVE), "http: re-check
  pending data before flushing on reused sockets", "http2: send deferred RST_STREAM on stream destroy";
- **bundled dependencies moved** - more than a patch release usually carries: OpenSSL 3.5.9 -> 3.5.10, undici
  8.14.1, llhttp 9.5.0, zstd 1.6.0, zlib, simdjson 5.3.0, libffi 3.8.2, nbytes 0.1.5. V8 (14.6.202.34) and npm
  (11.21.3) are unchanged (nodejs.org/dist/index.json);
- three `tools:` commits (CI only).

No new feature, no removed API, no change to the module loader or to npm. What Jacarium runs on this binary:
the UI build (vite) in the build stage, and the central server (jacarium-central/server.js: `http` /
`https.createServer`) in the runtime image, behind Caddy, which terminates TLS. The central server does not
use http2 or the permission model; the http / net / fs fixes are on paths it does use.

**Built and tested.** The arm64 image from this branch (the third entry of today): `node --version` is
v26.15.0, `/app/node-version` says the same, the UI builds under it. tests/container-deploy.test.mjs (the image
built and driven over HTTPS, the central server included; an image name and port of its own): 123 checks pass.
Grype reports nothing for the Node.js binary - neither here nor in the 4.10.0 image with 26.14.0, under the
database of 2026-12-11 - so the scan neither shows these CVEs nor confirms the fix; the VEX and
osv-scanner.toml have no statement for Node.js and are unchanged.

## 2026-12-11 - base image ubi9-minimal 9.9-1796753429 through the security lane at 2.9 days (libzstd RHSA-2026:109348, glib2 RHSA-2026:109517); `SECURITY_LANE_EVRS` is empty again

The proposal of 2026-12-10, carried out. **Base image 9.9-1796160797 -> 9.9-1796753429**: pushed 2026-12-08
19:39:28 to 19:39:40 UTC (Red Hat's catalogue, per architecture; built 18:13 - 18:14 UTC), pinned at about 18:12
UTC on 2026-12-11 - 2.9 days; seven days on 2026-12-15 19:39 UTC. Manifest list
`sha256:d529488be6796da23a6957df54c1ba7319372de0b1e35f941626998ccdbcfa2b` (amd64
`sha256:7705cb0cb82a2a1cdc595a7aa4885069a2257de73ee036d6ee24dbadf80f3398`, arm64
`sha256:7d2b6eaf15eddefa982d221f178adcbcd7df7e4af88366847be69740f5259c09`), read from
registry.access.redhat.com on 2026-12-11 and equal to the digest the entry of 2026-12-10 took from the
catalogue. What puts it in the lane are the two errata it carries, both past their own two days
(`scripts/verify-rpm-update.sh --cve ... --no-container`, no red flag for either):

- **RHSA-2026:109348**, libzstd 1.5.5-1.el9_9.1, Important, CVE-2026-124851, released 2026-12-07 22:38:33 UTC
  (3.8 days) - the build `SECURITY_LANE_EVRS` has raised since 2026-12-08;
- **RHSA-2026:109517**, glib2 2.68.4-29.el9_9.2, Moderate, CVE-2026-86469, released 2026-12-08 06:10:02 UTC
  (3.5 days) - the one finding of the scan of 2026-12-10.

Checked in both architecture variants, pulled by digest (`rpm -qa` in the old and the new base): 109 packages,
as before; against 9.9-1796160797 the list differs in exactly those two (libzstd 1.5.5-1.el9 ->
1.5.5-1.el9_9.1, glib2 2.68.4-29.el9_9.1 -> 2.68.4-29.el9_9.2), nothing added or removed; all 107 packages are
signed by Red Hat's release key (199e2f91fd431d51; the two `gpg-pubkey` entries aside); `rpm -V libzstd glib2`
is clean. **The image signature was verified** as on 2026-12-03: `skopeo copy` under a policy that rejects
everything but images signed by `RPM-GPG-KEY-redhat-release` (fingerprint 567E 347A D004 4ADE 55BA 8A5F 199E
2F91 FD43 1D51, the key from access.redhat.com/security/data/fd431d51.txt, the lookaside at
access.redhat.com/webassets/docker/content/sigstore) accepts the manifest list and both architecture
manifests, and the same policy refuses an image from another registry.

deploy/Containerfile: both `FROM` lines move to the new digest; `SECURITY_LANE_EVRS=""` (nothing is upgraded
by the lane at build time); `LANE_BASE_EVRS` gains `libzstd-1.5.5-1.el9_9.1`, so a base without exactly that
build fails the build by name. `UTIL_LINUX_MIN` is unchanged. tests/container_reproducible.test.py: the label
of the lane check says the list is empty (the check itself already accepted an empty list). No VEX decision
changes (there is none for libzstd or glib2).

**Not the newest build.** `latest` is now **9.9-1796881798** (pushed 2026-12-10 06:25:51 to 06:26:07 UTC,
manifest list `sha256:969c614c9128a36df6652a1b2a4e8cd20f3bb8ee0e95b4a2942389d374e82d74`), 1.5 days old at this
check - two days on **2026-12-12 06:26 UTC**. Against 9.9-1796753429 its arm64 package list differs in six
packages: glibc, glibc-common and glibc-minimal-langpack 2.34-290.el9_9 -> 2.34-290.el9_9.2, openssl-libs
3.5.9-1.el9_9 -> 3.5.10-1.el9_9, rpm and rpm-libs 4.16.1.3-43.el9_9 -> 4.16.1.3-45.el9_9. Not pinned, and its
signature not checked here. The catalogue now grades 9.9-1796753429 "B".

## 2026-12-11 - the image after the two: the gate fails on glibc CVE-2026-136270 (RHSA-2026:110819); Go 1.27.5 has its advisory ids; neither is taken here

**Built.** linux/arm64, podman, from the commit that moves the base, the way the release job builds
(`--format docker --timestamp <the commit's time>`); every assert of the build passes. In the image:
`libzstd-1.5.5-1.el9_9.1`, `glib2-2.68.4-29.el9_9.2`, `node --version` v26.15.0, 136 RPMs. Also in it, and not
from the base: **openssl-libs 3.5.10-1.el9_9**. `openssl` is one of the packages the runtime stage installs by
name, the repositories now serve 3.5.10, and it requires its libraries at the same build, so microdnf raised
openssl-libs past the base's 3.5.9-1.el9_9 - the float the Containerfile describes, with no lane decision
behind it. The erratum is RHSA-2026:111466 (Important, 13 CVEs, released 2026-12-09 18:07:54 UTC, two days old
minutes before the build). `scripts/verify-rpm-update.sh --advisory RHSA-2026:111466 --no-container
openssl-libs-3.5.10-1.el9_9` exits with a red flag, "not among the erratum's fixed packages"; Red Hat's data
lists the build as `openssl-libs-1:3.5.10-1.el9_9` (with the epoch), so this is probably the script's
comparison and not the erratum - not looked into further.

**The gate** (Grype 0.121.0, database built 2026-12-11 06:24 UTC, `--vex vex/jacarium-4.10.0.openvex.json
--ignore-states not-fixed,wont-fix --fail-on high`, the archive scanned as build.yml does): **fails**. 22
findings, 13 ids; one of them High:

- **CVE-2026-136270**, glibc / glibc-common / glibc-minimal-langpack 2.34-290.el9_9, fixed in
  2.34-290.el9_9.2: **RHSA-2026:110819**, Important (CVSS 7.8, local), released 2026-12-09 01:21:09 UTC - 2.7
  days old, so past the lane's two days. `OUTPUT_CHARSET` is not sanitised for AT_SECURE (setuid) programs: a
  local user who can set the environment of a setuid program can gain its privileges. Whether that has a path
  in the image (it runs as uid 1001; the build takes the setuid bit off mount and umount) was not assessed, and
  no VEX statement is written. The erratum also fixes CVE-2026-84243 (Medium).

The rest does not gate: glibc CVE-2026-84243 (Medium, the same erratum); rpm / rpm-libs 4.16.1.3-43.el9_9 with
CVE-2026-95519, CVE-2026-95520, CVE-2026-95521 and CVE-2026-103242 (Medium, fixed in 4.16.1.3-45.el9_9,
RHSA-2026:111400, released 2026-12-09 13:04:08 UTC); the Go findings below and go-jose/v3 GO-2026-6813, all of
severity "Unknown" to Grype. For comparison, the 4.10.0 arm64 image of 2026-12-08 under the same database: 49
findings, three of them High - this glibc one and openssl CVE-2026-124709 and CVE-2026-107494
(RHSA-2026:111466), which the branch's image no longer has; glib2 CVE-2026-86469 is gone as well.

**Two ways to close the glibc finding, neither taken on this branch - the maintainer's to choose.**

1. The lane's own mechanism: `SECURITY_LANE_EVRS="glibc-2.34-290.el9_9.2 glibc-common-2.34-290.el9_9.2
   glibc-minimal-langpack-2.34-290.el9_9.2"`. `scripts/verify-rpm-update.sh --cve CVE-2026-136270` for the
   three, run in the 9.9-1796753429 base (arm64): no red flag - the builds are in the erratum's fixed list,
   microdnf installs exactly them, signed RSA/SHA256 by 199e2f91fd431d51, vendor Red Hat, Inc., built
   2026-11-27, source glibc-2.34-290.el9_9.2.src.rpm. No image was built with it.
2. The base 9.9-1796881798 once it is past its two days (2026-12-12 06:26 UTC): it carries the glibc builds,
   openssl-libs 3.5.10 and rpm 4.16.1.3-45 (which also closes RHSA-2026:111400). `LANE_BASE_EVRS` names
   `rpm-4.16.1.3-43.el9_9` and `rpm-libs-4.16.1.3-43.el9_9` by exact build, so those two entries move to -45
   with it.

**Go 1.27.5: the advisory ids exist now; not taken on this branch.** The Go vulnerability database (entries
published 2026-12-08 23:02:11 UTC) names six for the standard library, each fixed in 1.27.5:

- GO-2026-7037 / CVE-2026-97048 - excessive allocations parsing media-type parameters (net/http form parsing,
  net/http/httputil.ReverseProxy, mime/multipart);
- GO-2026-7038 / CVE-2026-97050 - memory and CPU from unused error values in encoding/json and
  encoding/json/v2 decoding;
- GO-2026-7039 / CVE-2026-97049 - a small field name pins a large Content-Disposition header in memory
  (mime/multipart);
- GO-2026-7049 / CVE-2026-97053 - a connection to an HTTPS proxy pooled under the target's address (net/http
  client);
- GO-2026-7051 / CVE-2026-97044 - excessive CPU in IDNA processing (net/http client; **also
  golang.org/x/net/idna before 0.64.0**);
- GO-2026-7052 / CVE-2026-97047 - excessive CPU forwarding many trailers (net/http/httputil.ReverseProxy and
  the HTTP/2 server; **also golang.org/x/net/http2 before 0.64.0**).

The one thing in this repository built with Go is Caddy, in the `caddy` stage of deploy/Containerfile
(`golang:1.27.4-alpine`, `GO_VERSION=1.27.4`, `XNET_VERSION=v0.62.0`); there is no go.mod or Go source in the
tree. Grype reports all six against `stdlib go1.27.4` in the image, and GO-2026-7051 against
`golang.org/x/net v0.62.0` as well. Caddy is the internet-facing HTTP server and reverse proxy here, so the
server-side ones (7037, 7038, 7039, 7052) are the ones to read first; which of them Caddy's code reaches was not
analysed. The image `docker.io/library/golang:1.27.5-alpine`: amd64
`sha256:8880bf9b77fb0f31eaf36b526f5a11eeaa808318e3d54468af6ec8771f2229fb` and arm64
`sha256:65d3a95d796975da5652187b1a07f045db323be4f36a9549d40b7a6ae36f51dc`, both pushed 2026-12-08 18:25 UTC -
3.0 days, past the lane's two days. The tag's manifest list was pushed again on 2026-12-11 10:23 UTC and is
now `sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1`, no longer the
`sha256:373193bcdbf03ded14f4fce730caddd5fd877bebf719d7829c50a75589e45c8d` of 2026-12-10; the per-architecture
digests of 2026-12-10 were not recorded, so that the two images are unchanged rests on Docker Hub's push dates
alone. So Go 1.27.5 qualifies for the security lane, and x/net 0.64.0 (2026-12-08) comes into question with
it. deploy/Containerfile's Go lines are unchanged: the move is the maintainer's to start.

**Tests** (on the commit that moves the base; the host's Node.js is 24.18.0). `npm run lint` passes.
tests/container_reproducible.test.py (19), vex.test.py (66), apply_vex.test.py (12), verify_rpm_update.test.py
(20), github_workflows.test.py (167), cooldown_exceptions.test.py (21), backfill_release_bundles.test.py (14),
copr_assets.test.py (18), about-runtimes.test.mjs (11), urgent-dep-update.test.mjs (49),
whats-new-from-git.test.mjs (43), self-hosting-examples.test.mjs (64), deploy-podman-machine.test.mjs (17),
express5-servers.test.mjs (39) and container-deploy.test.mjs (123): every check passes. Not done: the amd64
image was not built or scanned, tests/run-all.sh was not run, the reproducible-build check (two builds
compared) was not run, and nothing was pushed.

## 2026-12-11 - Go 1.27.5 and golang.org/x/net 0.64.0 for the Caddy build through the security lane (GO-2026-7037 / 7038 / 7039 / 7049 / 7051 / 7052); x/crypto 0.60.0 comes with x/net

The maintainer's decision of 2026-12-11 on the entry above: Go 1.27.5 now, on the same branch, with x/net
0.64.0 if it is two days old; glibc waits for the base 9.9-1796881798 (not the lane) and is not touched here.
Checked from 20:57 UTC (the lane's two-day line: 2026-12-09 20:57 UTC).

**Go 1.27.4 -> 1.27.5** (the `caddy` stage of deploy/Containerfile: the image and `GO_VERSION`). The six
advisories are listed in the entry above. The image `docker.io/library/golang:1.27.5-alpine`, read from the
registry on 2026-12-11: manifest list
`sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1` (amd64
`sha256:8880bf9b77fb0f31eaf36b526f5a11eeaa808318e3d54468af6ec8771f2229fb`, arm64
`sha256:65d3a95d796975da5652187b1a07f045db323be4f36a9549d40b7a6ae36f51dc`; both built 2026-12-08 18:11 - 18:12
UTC and pushed 18:25 UTC, `GOLANG_VERSION=1.27.5`) - 3.1 days old when pinned.

- **The re-push of 2026-12-11.** The list recorded on 2026-12-10
  (`sha256:373193bcdbf03ded14f4fce730caddd5fd877bebf719d7829c50a75589e45c8d`) is still served by digest, so the
  two were compared entry by entry: 14 entries then, 16 now; the two added are `linux/riscv64` and its
  attestation manifest (Docker Hub: pushed 2026-12-11 10:22 UTC); every other entry, amd64 and arm64 among
  them, has the same digest in both. This corrects the entry above, which could only cite push dates.
- **The toolchain.** In the arm64 image, `go`, `gofmt`, `compile` and `link` are byte-identical to the ones in
  `go1.27.5.linux-arm64.tar.gz` from go.dev, whose sha256
  (`6646f0fca41f88090aef3ebbfc2b93a80b33c329f16f8a140302809eea0ebbdb`) is the one go.dev/dl lists. The amd64
  image was not compared.
- **The diff** is the release note: security fixes to encoding/json, encoding/json/v2, mime, mime/multipart and
  net/http, and bug fixes to cgo, the go command, the compiler, the runtime, crypto/fips140, crypto/tls,
  encoding/json, net, net/http and time. A minor release of the 1.27 line; the Go source was not diffed.

**golang.org/x/net 0.62.0 -> 0.64.0** (`XNET_VERSION`), the security lane at 3.0 days: published 2026-12-08
21:49:24 UTC. It is the module's side of GO-2026-7051 (x/net/idna) and GO-2026-7052 (x/net/http2), both
"fixed in 0.64.0". `scripts/verify-go-module.sh golang.org/x/net v0.64.0 --expect-sum ... --expect-mod ...`:
no red flag - checksum database record 73143393, `h1:53ifrhEzp+ONK30skBCpjs0ucZyn/eIpWUhqQQjrFNM=` (go.mod
`h1:gOcQcV4PHo2QhD63hJ2d6hB5KrznRWNqYXmFsfIVSWc=`), the hashes the build records and `caddy build-info` shows;
origin go.googlesource.com/net, tag v0.64.0, commit `65c284c7f939c05cc59a39ffb1ce2d420c74c273`. The diff from
0.62.0 (the GitHub mirror's comparison; the file list and commit subjects were read, not every line): 6
commits, 10 files -

- "idna: update from x/text, avoid excesive work in Punycode encoding" and "http2: avoid O(N^2) in trailer
  deduplication" (the two fixes: idna/idna.go, idna/punycode.go, http2/server.go);
- "http2: fix a few issues revealed by the net/http unified pool" (http2/transport_wrap.go and its test);
- "quic: retire read-closed streams on FIN" (quic/, which Caddy's HTTP/3 does not use - it is quic-go);
- two "go.mod: update golang.org/x dependencies".

No file added or removed, no new dependency. **One thing the go.mod change brings:** 0.64.0 requires
golang.org/x/crypto 0.60.0 (0.62.0 required 0.58.0), x/sys 0.50.0, x/term 0.48.0 and x/text 0.44.0. The last
three were already in the build at those versions (x/crypto 0.59.0 required them).

**golang.org/x/crypto 0.59.0 -> 0.60.0** (`XCRYPTO_VERSION`): not a fix, and not asked for - x/net 0.64.0
cannot be had without it. Tried in the golang image before anything was changed: with `XNET_VERSION=v0.64.0`
and x/crypto left at v0.59.0, the later `go get golang.org/x/crypto@v0.59.0` answers "downgraded
golang.org/x/net v0.64.0 => v0.63.0", and the build's own assert on x/net would then fail. 0.60.0 was published
2026-12-04 22:11:39 UTC and has no advisory against it or against 0.59.0, so it is not lane material by
itself; the commit was therefore made at 22:12 UTC on 2026-12-11, after its seven days (the ordinary lane),
and nothing was built with it before then. `scripts/verify-go-module.sh golang.org/x/crypto v0.60.0`: no red
flag - record 72875585, `h1:ZZMKc4TJTB73XU6H3cfAlI5bOWTnn47DUwAop52Vv/I=` (go.mod
`h1:NhOHI5RBk/SM9yMD4GtHS6kNo+dnvAWYDXffMinM6+U=`), origin go.googlesource.com/crypto, tag v0.60.0, commit
`988db5b9fb6ef97414c924ef49936378bcf0ca9c`. The diff from 0.59.0 (file list and commit subjects): 10 commits,
33 files - ssh and ssh/agent (the ssh-mldsa44-ed25519 composite algorithm, "do not check an accepted host key
again on re-key", documentation), "nacl/box: reject low-order public keys", two updates of the
x509roots/fallback bundle, a test dependency of acme; two files added (ssh/agent/composite.go and its test).
Which x/crypto packages Caddy links was not listed; the build still asserts that x/crypto/openpgp is not
among them.

**The whole module graph, before and after** (`go list -m all` and go.sum after the Containerfile's own
sequence of `go get` and `go mod tidy`, in the golang:1.27.5-alpine image): of some 660 lines, the x/net and
x/crypto versions and their four go.sum lines differ, and nothing else.

**Built and scanned** (linux/arm64, podman, as the release job builds; Grype 0.121.0, database of 2026-12-11
06:24 UTC, the 4.10.0 VEX, `--ignore-states not-fixed,wont-fix --fail-on high`), twice:

- with Go 1.27.5 alone: `caddy build-info` says `go go1.27.5`, x/net v0.62.0, x/crypto v0.59.0. The six
  `stdlib go1.27.4` findings are gone; GO-2026-7051 against `golang.org/x/net v0.62.0` remains. 16 findings, 8
  ids.
- with x/net 0.64.0 and x/crypto 0.60.0 as well: `caddy version` v2.11.9, `go go1.27.5`, x/net v0.64.0 and
  x/crypto v0.60.0 with the hashes above, x/sys v0.50.0, x/term v0.48.0, x/text v0.44.0; every assert of the
  build passes. **GO-2026-7051 is gone too: no finding for the Go standard library or x/net is left.** 15
  findings, 7 ids.

**The gate still fails**, on glibc CVE-2026-136270 alone (RHSA-2026:110819; the entry above) - as decided, to be
closed by the base 9.9-1796881798, two days old on 2026-12-12 06:26 UTC. What else is left does not gate: glibc
CVE-2026-84243 and the four rpm CVEs (Medium; the same base closes them) and go-jose/v3 GO-2026-6813
("Unknown", no fixed version listed, as before). The VEX and osv-scanner.toml are unchanged: the 4.10.0
document has no statement for the six advisories, and none is needed for an image that no longer has them.
vex/decisions.yaml still names x/net 0.62.0 and x/crypto v0.59.0 in its "fixed" statements for GO-2026-6860 /
6866 and GO-2026-5932; they describe the releases that fixed those and were left as they are.

**The epoch in scripts/verify-rpm-update.sh** (the red flag for openssl-libs in the entry above): confirmed,
not fixed. The script matches a requested build against the erratum's list as `<name>-0:<version-release>.`
or `<name>-<version-release>.`; RHSA-2026:111466 lists `openssl-libs-1:3.5.10-1.el9_9.<arch>` for all five
architectures - epoch 1 - so the match fails for any package whose epoch is not 0. The erratum does fix the
build; the flag is the script's.

**Tests** (on the commit that moves x/net; the host's Node.js is 24.18.0). tests/container_reproducible.test.py
names golang:1.27.5-alpine and `GO_VERSION=1.27.5`; tests/vex.test.py names `XNET_VERSION=v0.64.0` and
`XCRYPTO_VERSION=v0.60.0`. `npm run lint` passes. container_reproducible.test.py (19), vex.test.py (66),
apply_vex.test.py (12), verify_rpm_update.test.py (20), github_workflows.test.py (167),
cooldown_exceptions.test.py (21), backfill_release_bundles.test.py (14), copr_assets.test.py (18),
about-runtimes.test.mjs (11), urgent-dep-update.test.mjs (49), whats-new-from-git.test.mjs (43),
self-hosting-examples.test.mjs (64), deploy-podman-machine.test.mjs (17), express5-servers.test.mjs (39) and
container-deploy.test.mjs (123, the image built and driven over HTTPS through this Caddy): every check
passes. Not done: the amd64 image was not built or scanned, tests/run-all.sh was not run, the
reproducible-build check (two builds compared) was not run, and nothing was pushed.

## 2026-12-12 - base image ubi9-minimal 9.9-1796881798 through the security lane at 2.0 days (glibc RHSA-2026:110819, openssl RHSA-2026:111466, rpm RHSA-2026:111400); the gate passes on both architectures

The maintainer's decision of 2026-12-11 on the glibc finding: the newer base, not the lane. **Base image
9.9-1796753429 -> 9.9-1796881798**: pushed 2026-12-10 06:25:51 to 06:26:07 UTC (Red Hat's catalogue, per
architecture), pinned at about 06:50 UTC on 2026-12-12 - past the two days by minutes; seven days on
2026-12-17 06:26 UTC. Manifest list
`sha256:969c614c9128a36df6652a1b2a4e8cd20f3bb8ee0e95b4a2942389d374e82d74` (amd64
`sha256:24c239d562d1fc8de88eb32f294bf59a8155de37a5e554102b1f65d429bfdc0a`, arm64
`sha256:466db1f27264a9062fdb5cf81ec2fbc1d6f2ecf43f2ed49a766164ec9035530d`), read from
registry.access.redhat.com on 2026-12-12; it is still `latest`, graded "A" in the catalogue, and the newest
build there is. The errata it carries, each past its own two days:

- **RHSA-2026:110819**, glibc / glibc-common / glibc-minimal-langpack 2.34-290.el9_9.2, Important,
  CVE-2026-136270 (the finding that failed the gate on 2026-12-11) and CVE-2026-84243, released 2026-12-09
  01:21:09 UTC (3.2 days);
- **RHSA-2026:111466**, openssl-libs 3.5.10-1.el9_9, Important, 13 CVEs (CVE-2026-124709 and CVE-2026-107494
  the High ones to Grype), released 2026-12-09 18:07:54 UTC (2.5 days);
- **RHSA-2026:111400**, rpm / rpm-libs 4.16.1.3-45.el9_9, Moderate, CVE-2026-95519, CVE-2026-95520,
  CVE-2026-95521 and CVE-2026-103242, released 2026-12-09 13:04:08 UTC (2.7 days).

`scripts/verify-rpm-update.sh --advisory ... --no-container`: no red flag for glibc and rpm; for openssl-libs
the one flag of the script's epoch comparison (the entry of 2026-12-11; the erratum lists
`openssl-libs-1:3.5.10-1.el9_9` for every architecture). The script is unchanged.

Checked in both architecture variants, pulled by digest (`rpm -qa` in 9.9-1796753429 and in the new base): 109
packages, as before; the list differs in exactly six packages, the same six on amd64 and arm64, each one of
the three errata above, nothing added or removed and nothing unexpected:

| Package | 9.9-1796753429 | 9.9-1796881798 | Erratum |
|---|---|---|---|
| glibc, glibc-common, glibc-minimal-langpack | 2.34-290.el9_9 | 2.34-290.el9_9.2 | RHSA-2026:110819 |
| openssl-libs | 3.5.9-1.el9_9 | 3.5.10-1.el9_9 | RHSA-2026:111466 |
| rpm, rpm-libs | 4.16.1.3-43.el9_9 | 4.16.1.3-45.el9_9 | RHSA-2026:111400 |

All 107 packages are signed by Red Hat's release key (199e2f91fd431d51; the two `gpg-pubkey` entries aside).
`rpm -V` of the six reports three missing paths (`/var/cache/ldconfig`, `/usr/lib/rpm/rpm.daily`,
`/usr/lib/systemd/system/rpmdb-rebuild.service`) and no changed file; 9.9-1796753429 reports the same three,
so they are how the minimal image is made, not this build. **The image signature was verified** as before:
`skopeo copy` under a policy that rejects everything but images signed by `RPM-GPG-KEY-redhat-release`
(fingerprint 567E 347A D004 4ADE 55BA 8A5F 199E 2F91 FD43 1D51) accepts the manifest list and both
architecture manifests, and the same policy refuses an image from another registry.

deploy/Containerfile: both `FROM` lines move to the new digest; `SECURITY_LANE_EVRS=""` stays. `LANE_BASE_EVRS`:
`rpm` and `rpm-libs` move from 4.16.1.3-43.el9_9 to 4.16.1.3-45.el9_9, and the list gains
`glibc-2.34-290.el9_9.2`, `glibc-common-2.34-290.el9_9.2`, `glibc-minimal-langpack-2.34-290.el9_9.2` and
`openssl-libs-3.5.10-1.el9_9`; libzstd and the others stay. `UTIL_LINUX_MIN` is unchanged.
tests/container_reproducible.test.py: the label of the lane check names the base and the three builds.
tests/vex.test.py: the check that the image is held to the rpm build names -45 (the decisions' "fixed"
statements for RHSA-2026:99593 still name the -43 that fixed those two CVEs; -45 is the build after it).

**One consequence of naming openssl-libs, for the maintainer to keep or drop.** The runtime stage installs the
`openssl` program by name, and it requires its libraries at its own build. Until now a newer openssl in the
repositories raised openssl-libs past the base silently (as it did on 2026-12-11); with
`openssl-libs-3.5.10-1.el9_9` asserted, the next openssl erratum fails the build by name until the list or the
base moves. That is what the list is for, but it is the first entry that a repository move alone can break.

**Built and scanned, both architectures** (podman, `--format docker --timestamp <the commit's time>`, as
build.yml builds; the amd64 image under emulation on an arm64 machine, not on a native runner), from the commit
that moves the base. In each image: `glibc-2.34-290.el9_9.2`, `openssl-libs-3.5.10-1.el9_9` (and `openssl` at
the same build), `rpm-4.16.1.3-45.el9_9`, `libzstd-1.5.5-1.el9_9.1`, `glib2-2.68.4-29.el9_9.2`; `node
--version` v26.15.0; `caddy build-info`: `go go1.27.5`, x/net v0.64.0, x/crypto v0.60.0; 136 RPMs; every
assert of the build passes.

**The gate passes on arm64 and on amd64** (Grype 0.121.0, `--vex vex/jacarium-4.10.0.openvex.json
--ignore-states not-fixed,wont-fix --fail-on high`, the archive scanned as build.yml does). One finding is
left in each, not gating: go-jose/v3 v3.0.5 GO-2026-6813 (severity "Unknown", no fixed version listed, as
before). The glibc, rpm, openssl, glib2, Go standard library and x/net findings of the last two days are
gone. The database is the one built 2026-12-11 06:24 UTC: `grype db update` on 2026-12-12 06:45 UTC answered
that nothing newer is published, so the scan is a day behind the advisories. Grype still reports nothing for
the Node.js binary. The VEX and osv-scanner.toml are unchanged.

**Tests**, after merging main into the branch (a clean merge: main touched no file this branch changes; the
host's Node.js is 24.18.0). `npm run lint` passes. container_reproducible.test.py (19), vex.test.py (66),
apply_vex.test.py (12), verify_rpm_update.test.py (20), github_workflows.test.py (167),
cooldown_exceptions.test.py (21), backfill_release_bundles.test.py (14), copr_assets.test.py (18),
about-runtimes.test.mjs (11), urgent-dep-update.test.mjs (49), whats-new-from-git.test.mjs (43),
self-hosting-examples.test.mjs (64), deploy-podman-machine.test.mjs (17), express5-servers.test.mjs (39) and
container-deploy.test.mjs (123, the arm64 image built from the merged tree and driven over HTTPS): every check
passes. The two scanned images were built before the merge; main's changes are application code and its tests, none in
deploy/. Not done: tests/run-all.sh was not run, the reproducible-build check (two builds compared) was not
run, the amd64 image was not started, and nothing was pushed.

## 2026-12-14 - the round for 4.12.0: the five open Dependabot pull requests through the ordinary lane (the npm group with chart.js 4.6.3, setup-node 7.2.0, openai 3.65.0, anthropic 2.17.0, google-genai 3.7.0); tar and glob: no fix inside the parents' ranges, every advisory already decided

Checked from 05:33 UTC (the seven-day line: 2026-12-07 05:33 UTC; the lane's two-day line: 2026-12-12 05:33
UTC), on branch deps/2026-12-14 from main at 1fdb75ab. Nothing here went through the security lane: every
version taken is older than seven days, counted to the hour from its publish time on the registry (npm's
`time`, PyPI's upload time, the GitHub release), not from the pull request's date. `.npmrc` still says
`min-release-age=7` and the install ran under it; the pip lock was resolved with its seven-day cutoff
(releases up to 2026-12-07 00:00 UTC), so backend/cooldown-exceptions.txt is unchanged. One commit per
group. OSV lists no advisory for any version taken, nor for the versions they replace.

| Package | From | To | Published (UTC) | Age at the check | Publisher and provenance |
|---|---|---|---|---|---|
| js-yaml | 5.5.0 | 5.5.1 | 2026-12-06 16:53 | 7.5 days | the same account; registry signatures; no provenance, as before |
| lucide-react | 1.86.0 | 1.88.0 | 2026-12-05 06:11 | 9.0 days | provenance, lucide-icons/lucide `ci.yml`, commit `2f44fd7ca3943a86f73de4416ab316c8261eb232`; digest = the lock's integrity |
| prettier | 3.10.1 | 3.10.2 | 2026-12-03 08:35 | 10.9 days | the same trusted publisher; registry signatures; no provenance, as before |
| chart.js | 4.6.1 | 4.6.3 | 2026-12-06 18:12 | 7.5 days | provenance, chartjs/Chart.js `release.yml` at `refs/tags/v4.6.3`, commit `027cc91d6ef936d545bb4eb630aecf298240c02a` (the tag's); digest = the lock's integrity |
| @kurkle/color (under chart.js) | 0.3.4 | 0.6.6 | 2026-11-19 15:39 | 24.6 days | now GitHub Actions with provenance (kurkle/color `main-ci.yml`); 0.3.4 was the author's account, without |
| @fontsource/atkinson-hyperlegible, -mono, lexend, opendyslexic, red-hat-mono, red-hat-text, sora | 5.3.0 | 5.3.1 | 2026-12-06 12:57 - 13:23 | 7.7 days | the same account; provenance, fontsource/font-files (`manual-run.yml`; 5.3.0: `bump-minor.yml`), commit `20e09d8a80b9c90cc5cfc93efe7292e44c087645`; digest = the lock's integrity |
| actions/setup-node | 7.1.0 | 7.2.0 | 2026-12-02 02:48 | 12.1 days | tag `v7.2.0` -> commit `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`, signature verified, an immutable release |
| openai | 3.60.0 | 3.65.0 | 2026-12-05 04:19 | 9.1 days | the same author; the same Trusted Publisher (openai/openai-python `create-releases.yml`, environment `publish`) |
| anthropic | 2.14.0 | 2.17.0 | 2026-12-03 18:31 | 10.5 days | the same author; no provenance, as before |
| google-genai | 3.6.1 | 3.7.0 | 2026-12-02 23:53 | 11.2 days | the same author; provenance as before |

**npm (#73), one commit.** The registry record of each was compared with the version it replaces: the same
publisher, the registry signatures, no install script; the tarballs of js-yaml, chart.js, @kurkle/color and
the seven font packages were diffed.

- **chart.js 4.6.3** replaces the held 4.6.1; **4.6.2 is skipped** - its attestation still answers 404
  (2026-12-14 05:40 UTC). It is a patch release in name only: besides fixes it carries refactors to
  TypeScript, a new build (rollup 4, vitest) and changes in what a chart draws - linear and logarithmic
  tick generation (`stepSize`, the grace range, the first logarithmic tick, a duplicate last tick with
  `bounds: 'data'`), legend rows as tall as their tallest item, bars cut off by the chart area found
  through their visible part, a tooltip that ends when the pointer leaves the chart area, a hidden dataset
  no longer active. Two features added for it were reverted before the release (#12614, #12615). Its one
  dependency moves from @kurkle/color ^0.3.0 to ^0.6.6, three minors of a 0.x package, with a new publisher
  (trusted publishing with provenance in place of the author's token): no dependency of its own, no
  network, storage, eval or environment use in its bundle; its `prepare` script (`git config
  core.hooksPath`) runs for a git checkout, not for an install from the registry. The app loads
  `dist/chart.umd.js` alone, inlined into the diagnostics frame (src/components/DiagnosticsPage.jsx) and
  vendored to backend/static/vendor by scripts/vendor-assets.mjs; that file bundles the colour library,
  names the same two hosts as 4.6.1's (in its banner) and uses no network or storage API.
- **js-yaml 5.5.1**: the diff of `dist/js-yaml.mjs` was read. Text after a document end marker on the same
  line is an error now; properties (`!tag`, `&anchor`) before a block node are parsed more strictly;
  sequence keys of the v4-style mapping are cut at 20 items / 256 characters and binary keys refused; the
  v4-compatible `!!timestamp` takes dates that do not exist, as js-yaml 4 did; `sortKeys` keeps an anchor
  before its aliases; a root block scalar that starts with a space is dumped double-quoted. No advisory
  names 5.5.0.
- **lucide-react 1.88.0**: all 266 names the app imports are exported and none renders blank. 23 of the
  265 icons differ from 1.86.0's markup: **Send was redrawn upstream** (a fuller paper plane) - the one
  change a user sees; EyeOff, ImageOff and Star differ in a rounded arc radius (10.747 -> 10.8, 1.99 -> 2,
  2.123 -> 2.12); 19 differ in path notation alone (arc flags written apart). `lucide-react/icons/play` and
  `/square` (src/utils/runBlockButton.js) are unchanged. 1.89.0 - 1.91.0 are inside their seven days.
- **prettier 3.10.2**: Flow definite assignment assertions, a missing semicolon after an ignored class
  property, `.eslintrc` no longer taken for YAML. The app loads `prettier/standalone` and its parsers on
  demand (the formatter tools). 3.10.3 was published today.
- **The seven @fontsource packages 5.3.1**: in each tarball `package.json` alone differs from 5.3.0 (the
  version and `publishHash`); every font file and style sheet is byte-identical, so what a reader sees
  cannot change. The publishing workflow is `manual-run.yml` this time (`bump-minor.yml` in July), in the
  same repository, by the same account.

No package is added to the lock and none leaves it. `npm audit signatures` (with the two test-only
packages installed): 877 packages with verified registry signatures, 181 with verified attestations.

**actions/setup-node 7.2.0 (#72).** The tag was read from the repository's public API: `refs/tags/v7.2.0`
is commit `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (signature verified; the release is immutable), and
build.yml names that commit with `# v7.2.0`, as every step is pinned. `actions/*` is covered by "Allow
actions created by GitHub" (docs/security/github-settings.md): the allowed-actions setting needs no
change. The release: the Node manifest fetched without running into API rate limits, prereleases left out
of the `latest` / `current` / `node` aliases, an `allow-alpha` input, the GitHub token instead of
`mirror-token` sent to GitHub endpoints, handlebars 4.7.10, undici 6.29.1. The one step that uses the action
reads an exact version from `.nvmrc` and sets no token, mirror or alias.

**The three AI SDKs (#67, #68, #69), one commit each, no code change.** `backend/lock-requirements.sh` after
each pin in backend/requirements.txt: the lock moves in that one pin each time (113 pins before and after);
`pip check` is clean. `scripts/verify-pypi-release.py` for each: no change of author or maintainer, no
provenance lost, every digest equals the index. Each exits with flags, of the kinds seen before, and the
flagged files were read:

- **openai 3.65.0** (14 flags): four new resource packages whose `__init__` re-exports count as eval use,
  two new type modules that name a URL, the optional `realtime` extra's websockets range (<16 -> <18; not
  installed). The changelog 3.61.0 - 3.65.0: nothing touches the key, the base URL, proxies, chat
  completions or the model list. 3.64.0's breaking change is a type of the external-storage Admin API.
- **anthropic 2.17.0** (52 flags): new type modules of the Bedrock managed-agents and analytics APIs that
  name a URL, and `lib/tools/agent_toolset.py`, whose bash tool now runs its shell in a session of its own
  with a watchdog (2.16.0's notes say so); the backend imports neither; the dependencies are unchanged. The
  changelog 2.15.0 - 2.17.0: the API version (2026-10-21), `Authorization: Bearer`, the base URL and the
  proxy rule of 2.14.0 are unchanged. A connection that drops while a stream is read now raises
  `anthropic.APIConnectionError` (`APITimeoutError` for a timeout) instead of httpx2's error, an API error's
  message is the API's own message instead of the whole body, and a connection error names the host, the
  cause and the timeout: the handlers catch `Exception` and pass the text on, so the wording a user reads
  can differ and nothing else. **2.15.0 drops `claude-sonnet-4-5` and `claude-sonnet-4-5-20250929` from the
  SDK's list of known models as retired.** The parameter still takes any string, so the SDK sends them as
  before - but they are the built-in defaults (`ANTHROPIC_DEFAULT_MODEL_API` / `_VERTEX` in
  backend/ai_chat.py, `DEFAULT_CLAUDE_MODEL` in src/utils/aiDefaults.js, the fallbacks in the chat
  components). Not changed here: which model replaces them is the maintainer's to decide, and only a
  request to the real API shows what it answers for them today. (Decided since: the built-in default is
  `claude-sonnet-5-5` on the direct API and on Vertex AI alike, and `global.anthropic.claude-sonnet-5-5`
  on Bedrock, whose raw body no longer carries the temperature - the current models answer a non-default
  one with a 400; a model set in Settings or saved with a conversation is left as it is.)
- **google-genai 3.7.0** (7 flags): the new agent templates module and the agents module (the word
  "requests" in docstrings), two more environment reads in `_api_client.py` (the "both keys are set"
  warning, now given only when no key is passed), a new optional extra `pillow` (not installed). The API
  version is still taken from `http_options` first, so the two API-key clients stay on `v1beta`
  (`GEMINI_API_VERSION`); the default, the key header, the trust store and the proxy rule are unchanged.
  With a key passed to the client, `GOOGLE_API_KEY` / `GEMINI_API_KEY` in the environment are no longer
  looked at. The decoding and retry fixes are for the aiohttp and AuthorizedSession transports.

The next versions (openai 3.66.0 of 2026-12-07 20:10 UTC, anthropic 2.18.0 of 2026-12-07 18:37 UTC,
google-genai 3.8.0 of 2026-12-08 03:14 UTC) are inside their seven days: the versions taken are the newest
the rule allows and the ones the pull requests name.

**tar and glob (GitHub's Dependabot alerts): nothing to install, nothing new to decide.**

- Where they come from (`npm ls tar glob`): **tar 7.5.24** under electron-builder 26.18.0 >
  app-builder-lib 26.18.0 (`tar ^7.5.7`) and under @electron/rebuild 4.2.1 > node-gyp 12.4.0 (`tar ^7.5.4`);
  **glob 7.2.3** under app-builder-lib > @electron/asar 3.4.1 (pinned exactly; `glob ^7.1.6`) and under
  electron-builder-squirrel-windows > electron-winstaller 5.4.0 > temp 0.9.4 > rimraf 2.6.3 (`glob
  ^7.1.3`). Checked again today: `npm ls --omit=dev tar glob` is empty, jacarium-central's lock has
  neither, no file of the app, the Electron main process, the backend or the scripts imports either, and
  the image copies only jacarium-central's production node_modules.
- **No fixed tar 7 exists**: 7.5.24 (2026-11-26) is still the newest 7.x; every one of the 22 advisories
  `npm audit` and OSV list for it is fixed in 8.0.0 (GHSA-7c32-79xj-j3jp in 8.0.2). **No fixed glob 7
  exists**: GHSA-c6wh-w8c3-cv3g is fixed in 14.0.6 alone.
- **The parents.** electron-builder / app-builder-lib 26.18.1 (the `v26` tag, 2026-10-26) still asks for
  `tar ^7.5.7` and @electron/asar 3.4.1. **27.0.0-alpha.17 (2026-12-06 16:27 UTC) is the first
  app-builder-lib that asks for `tar ^8.0.0`** (and @electron/asar ^4.3.2, whose glob is ^14.0.2) - a
  prerelease of the next major, outside package.json's `^26.18.0`, not taken. node-gyp 13.2.0 (2026-12-09,
  inside its seven days) asks for `tar ^8.0.2`, but @electron/rebuild 4.2.1, still the newest, asks for
  node-gyp ^12.2.0. electron-winstaller 5.4.4 still asks for @electron/asar ^3.2.1 and temp ^0.9.0, and
  temp 0.9.4 (2020) is the newest. So no fix comes in inside the ranges the parents allow; the maintainer
  confirmed on 2026-12-14 that tar 8 is not forced and no override is set against electron-builder's range.
  The way out is electron-builder 27 stable.
- **Every id is decided already**: the 22 tar advisories and the glob one each have a `not_affected`
  decision in vex/decisions.yaml (2026-12-02, 2026-12-05, 2026-12-08) and an entry in osv-scanner.toml (24
  with the minimatch one), and tests/npm-audit-clean.test.mjs passes on this branch - it lets them through
  only while they are dev-only and the code guard (tests/helpers/audit-exceptions.mjs: the callers of tar,
  where the archives come from, the reviewed versions) holds over the installed tree. vex/decisions.yaml,
  the VEX and osv-scanner.toml are unchanged by this round. GitHub's alert list itself was not read here;
  it was given as 18 alerts for tar and 1 for glob. An alert whose id is not among these 23 would be new
  and undecided.
  tar: GHSA-25mm-r35j-6hgm, GHSA-mhqm-9wj8-w7r4, GHSA-jmj2-9c5q-vw73, GHSA-hqgx-p3r3-2cfg,
  GHSA-gvrf-jx37-rjv5, GHSA-6wwr-g865-f46r, GHSA-4pf9-5fpx-xmr6, GHSA-3wwj-8j6r-q339, GHSA-98v3-7xjr-fg83,
  GHSA-wpwg-r92p-fjjh, GHSA-rgjp-p5j7-w36x, GHSA-qv2w-fc3h-pm27, GHSA-p96f-8xj2-g85p, GHSA-mpg7-vg3p-wc3m,
  GHSA-ffhw-4r4q-5cwv, GHSA-7c32-79xj-j3jp, GHSA-72fp-85cc-g945, GHSA-xm6h-2993-3ch9, GHSA-9hmx-4f52-v64x,
  GHSA-9239-v992-p74f, GHSA-5qxq-cgm8-6j7r, GHSA-343g-5v7x-x325; glob: GHSA-c6wh-w8c3-cv3g.

**Not taken, and why.** lucide-react 1.89.0 - 1.91.0, prettier 3.10.3, js-yaml 5.6.0 (2026-12-09), openai
3.66.0 and later, anthropic 2.18.0 and later, google-genai 3.8.0 and later, node-gyp 13.2.0: inside their
seven days. Still held: @codemirror/view at 6.43.15. Still waiting: Electron 45.7.0 (from 2026-12-16 16:50
UTC), cryptography 51 (a major, the maintainer's), Python 3.14.11.

**Tests**, in the worktree of this branch alone (its own copy of node_modules and of backend/venv, the three
SDKs installed from the new lock; the host's Node.js is 24.18.0). `npx vite build` and `npm run lint` pass.

- For the npm group, 31 node tests: yaml-text, diagnostics-detail-pages, no-remote-assets, diagnostics-icons,
  icon-scale, icons-scale-live, reading-aids, reading-aid-profiles, reading-aids-live,
  reading-aids-diagnostics-live, reading-aids-pages-live, toasts-dialogs-reading-aids-live, font-size-units,
  diagnostics-frame-fonts, pdf-export-fonts, code-font-live, bundle-code-splitting, about-credits-licences,
  npm-audit-clean, audit-mitigations, diagnostics-log-histogram, diagnostics-log-view,
  diagnostics-frame-theme, reduce-motion, sos-open-files-frame, sos-hugepages-memory-frame,
  mustgather-audit-frame, sos-blame-frame, data-colours-live, diagnostics-nested-tables-frame and
  **diagnostics-ui-consistency** (every chart of the diagnostics pages through chart.js 4.6.3: 16,487
  checks, 93 minutes): every check passes. toasts-dialogs-reading-aids-live failed two checks on its first
  run (the unsaved-changes dialog of the theme editor did not open) and passed three times in a row
  afterwards.
- For the SDKs, the lock and the tools: ai_sdk_wire.test.py (53 checks, with openai 3.65.0, anthropic 2.17.0
  and google-genai 3.7.0), anthropic_sdk_params, ai_chat_gemini (20), ai_chat_timeout (12), ai_chat_tokens,
  ai_models_defaults (8), verify_pypi_release (34), verify_go_module (14), verify_rpm_update (20),
  requirements_lock_consistency, cooldown_exceptions (21), github_workflows, vex, apply_vex,
  sos_tracked_issues, flask_compress_responses (24), markdownify_output (17); and app-version-consistency,
  urgent-dep-update, whats-new-from-git, release-command, marked-sanitised-html,
  electron-spellcheck-dictionaries, terminal-native-module: every check passes.
- **privacy-scan.test.mjs fails, on main as on this branch**: `scripts/privacy-scan.sh --ref 1fdb75ab`
  reports the same one finding, a "home path" in tests/diagnostics-nested-tables-frame.test.mjs line 132
  (a synthetic `useradd` log line of the fixture, merged on 2026-12-13). Nothing this round changed is
  named; it is not fixed here and has to be before the full suite can be green.
- Not run: tests/run-all.sh; the frozen (PyInstaller) backend and the installers were not built (no
  electron-builder run, so nothing was signed); no container image was built; no request was made to a real
  provider. express5-servers.test.mjs needs jacarium-central/node_modules, which this worktree does not
  have (jacarium-central is untouched by the round).

**A test of this round opened the real profile and made macOS ask for Keychain access.** At 16:05 local
time tests/smoke-boot-after-dep-update.mjs was run here by mistake - it is the by-hand check for after a
dependency update, deliberately not part of run-all.sh. It launched the real Electron with the caller's
environment and no `JACARIUM_USER_DATA_DIR` or `--use-mock-keychain`, so the app (this branch's code, from
an Electron binary the test had just downloaded into the worktree's node_modules) opened the developer's own
profile for about 40 seconds: Chromium's profile files, `Preferences` and `profile.json` there carry that
minute's time, and reading the encrypted settings through safeStorage raised the Keychain prompt, which the
maintainer denied. The run failed ("React never mounted") and was not repeated. The test now runs on a
profile made for the run with the mock keychain, and ends the Electron it started when a check fails (its
own commit on this branch); it was not run again after the change. tests/diagnostics-live-driver.mjs, the
interactive diagnostics tool, launches Electron the same unprotected way (line 89) and is left as it is.
Every other test of this round that opens a browser does so through playwright-core's headless Chromium, on
a temporary profile with the mock keychain.

## 2026-12-17 - go-jose v3 GO-2026-6813 in Caddy's build: a fourth not_affected statement, nothing to install

Grype (0.121.0, the database built 2026-12-16 06:19:50 UTC) on the 4.14.1 image, both architectures, with
`--vex vex/jacarium-4.14.1.openvex.json --ignore-states not-fixed,wont-fix` lists **GO-2026-6813** for
github.com/go-jose/go-jose/v3 v3.0.5 in /usr/local/bin/caddy: severity "Unknown", no fixed version, so it never
gated (the entries of 2026-12-11 and 2026-12-12 left it as "not gating"), but it stood in every scan with no
decision behind it.

- **What it is**, from the database Grype already holds (`grype db search vuln GO-2026-6813`; nothing was
  downloaded): the Go vulnerability database's record, published 2026-12-09 23:02:18 UTC - "Parsing deeply
  nested JSON structures can exceed Go's stack limit, and decrypting a ciphertext with A128CBC-HS256,
  A192CBC-HS384, or A256CBC-HS512 can panic on untrusted input". Its one alias there is
  **GHSA-6mp9-8xrw-74r4**, the go-jose repository's own advisory; the fix it names is v4.1.5, and there is no
  fixed v3. The symbols Grype matched are go-jose/v3's `json` scanner and decoder and `cipher.cbcAEAD.Open` /
  `NewCBCHMAC` / `unpadBuffer`.
- **It is not an alias of a decided advisory.** The two flaws read like those of GHSA-vvm8-gf78-28g4
  (CVE-2026-116586, "Panics in JSON parsing") and GHSA-4w3g-jfj2-cw2q (CVE-2026-116585, "Panic during CBC-HMAC
  processing"), decided on 2026-11-22, but the database ties GO-2026-6813 to neither id, and Grype does not
  suppress it through them (the three statements are applied, this finding stays open). So it gets a statement
  of its own and the three entries are left as they are.
- **The decision** (the maintainer's, 2026-12-17): `not_affected`, `vulnerable_code_not_in_execute_path`, from
  4.4.4, component `pkg:golang/github.com/go-jose/go-jose/v3@v3.0.5` - the reasoning of 2026-11-22, which still
  holds as written: v3 is linked only through go.step.sm/crypto/jose for smallstep's certificate authority
  (Caddy's internal CA and the acme_server handler); deploy/Caddyfile has `admin off`, `auto_https off`, its
  certificate from files and no `tls internal`, `pki` or `acme_server` (tests/vex.test.py checks those lines
  with the statements), so the authority is never provisioned and nothing parses JOSE through this module. The
  module and its version are the ones of 2026-11-22 (v3.0.5; the Caddy stage is unchanged since Go 1.27.5 on
  2026-12-11). Not re-run here: `go mod why -m` in the Caddy stage, and whether smallstep/certificates has a
  release on go-jose v4 by now.
- **Generated files.** vex/jacarium-4.14.1.openvex.json is the released document and is not touched; the next
  release's document is written by scripts/release.cjs. osv-scanner.toml holds npm components only: a fresh
  `scripts/vex.py --osv-lock-config` is byte-identical to the committed file.
- **Checked.** A document generated for 4.14.1 from the decisions as they now are (85 statements, written
  outside the repository, `scripts/vex.py --check`: valid) against the two 4.14.1 archives: GO-2026-6813 is among
  the suppressed matches (four for go-jose/v3, three before) and no longer in the table; the gate
  (`--fail-on high`) exits 0 on arm64 and amd64, as it did before. What is left in that table is gnupg2
  CVE-2026-105712 (the next entry). tests/vex.test.py (66 checks; the go-jose check names the four ids and the
  alias) and tests/apply_vex.test.py pass.

## 2026-12-17 - gnupg2 2.3.3-6.el9_9 through the security lane at 3.0 days (RHSA-2026:113965, CVE-2026-105712, Low)

Grype (0.121.0, the database built 2026-12-16 06:19:50 UTC) on the 4.14.1 image, both architectures, lists
**gnupg2 2.3.3-5.el9_7**, CVE-2026-105712, Low, fixed in 0:2.3.3-6.el9_9 ("first observed" 2026-12-16 in that
database). Not gating (`--fail-on high`), and the 4.14.1 gate passed with it; it is the one fixable finding left
in the table.

**The age.** The erratum was released 2026-12-14 05:51:17 UTC: two days old on 2026-12-16 05:51:17 UTC, **3.0
days old when taken on 2026-12-17**, so the build comes through the lane with no exception. The 2026-12-16 that
Grype shows beside the fix is only the day its database first observed the fixed build, not the erratum's date.
The lane's clock is the erratum's first release - what scripts/verify-rpm-update.sh measures and the earlier
entries here use - which the maintainer confirmed for this build on 2026-12-17.

**The erratum** (`scripts/verify-rpm-update.sh --cve CVE-2026-105712 gnupg2-2.3.3-6.el9_9`, 2026-12-17 05:02
UTC):

    == CVE-2026-105712: public 2026-10-05T18:53:09Z severity Low
       Red Hat Enterprise Linux 9: RHSA-2026:113965 2026-12-14T00:00:00Z gnupg2-0:2.3.3-6.el9_9
    == RHSA-2026:113965: Red Hat Security Advisory: gnupg2 security, bug fix, and enhancement update
       released 2026-12-14T05:51:17+00:00 severity Low cves CVE-2026-105712
       age 3.0 days
       fixed: gnupg2-2.3.3-6.el9_9: aarch64, ppc64le, s390x, src, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1796881798@sha256:969c614c9128a36df6652a1b2a4e8cd20f3bb8ee0e95b4a2942389d374e82d74: microdnf upgrade gnupg2
       gnupg2-2.3.3-6.el9_9.aarch64: signature RSA/SHA256, Thu Dec  3 09:07:19 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Tue Dec  1 18:40:06 2026, source gnupg2-2.3.3-6.el9_9.src.rpm

    no red flag

- **RHSA-2026:113965**, gnupg2, Low, CVE-2026-105712 alone, released **2026-12-14 05:51:17 UTC - 3.0 days old**
  at the check. gnupg2-2.3.3-6.el9_9 is among the erratum's fixed packages; `microdnf upgrade` in the pinned
  base (9.9-1796881798, gpgcheck on) installs exactly that build from ubi-9-baseos-rpms, signed RSA/SHA256 by Red
  Hat's release key (199e2f91fd431d51), vendor Red Hat, Inc., built 2026-12-01, source
  gnupg2-2.3.3-6.el9_9.src.rpm; `rpm -V gnupg2` is clean afterwards. The package's changelog for 2.3.3-6
  (2026-11-25) names two fixes: CVE-2026-105712 (RHEL-276533) and CVE-2025-30258 (RHEL-306389) - the second is
  not in the erratum's CVE list, and Grype still reports it as not fixed for the new build.
- **Both architectures, one package.** `microdnf repoquery` in the pinned base lists gnupg2-2.3.3-6.el9_9 (and
  gnupg2-smime at the same build) for aarch64 and for x86_64, and `microdnf upgrade gnupg2-2.3.3-6.el9_9`
  replaces 2.3.3-5.el9_7 with it in both - "Upgrading: 1 packages", nothing installed or removed. gnupg2-smime
  is not in the image, and the one package that requires gnupg2, gpgme 1.15.1-6.el9, stays at its build: no
  companion moves with it. 9.9-1796881798 has 2.3.3-5.el9_7; whether a newer base carries the new build was not
  looked up.
- **The flaw**: gpgtar, extracting with `--directory` into a directory that already holds a symlink, follows it
  and creates or overwrites a file outside that directory, with the extracting user's permissions (CWE-61;
  CVSS 3.6, AV:L/AC:H/UI:R). /usr/bin/gpgtar is in the image because the base ships gnupg2 for microdnf's
  signature checks (through gpgme), which run while the image is built. No Jacarium code runs gpg or gpgtar
  (backend, central server, runner supervisor, entrypoint: no call). A person with a runner terminal could run
  gpgtar there by hand, as their own uid in their own files. No `not_affected` statement is written: the fix is
  a signed build that is there to be taken.

**The change.** deploy/Containerfile: `SECURITY_LANE_EVRS="gnupg2-2.3.3-6.el9_9"` - microdnf upgrades to exactly
that build and `rpm -q` asserts it; the comment above the line carries the erratum, its date and its age.
`LANE_BASE_EVRS` and `UTIL_LINUX_MIN` are unchanged. tests/container_reproducible.test.py: the label names the
build. The list is to be emptied again by the base image that carries the build (gnupg2 then moves to
`LANE_BASE_EVRS`).

**Built and scanned** (linux/arm64, this change in the worktree, `podman build --platform linux/arm64 --format
docker --timestamp <the commit's time> -f deploy/Containerfile`, under a test tag that is no release's and was
removed afterwards): the lane step replaces gnupg2 2.3.3-5.el9_7 with 2.3.3-6.el9_9 and nothing else, the
assert passes, `rpm -q gnupg2` in the finished image answers gnupg2-2.3.3-6.el9_9.aarch64, and its `rpm -qa`
(136 packages) differs from the 4.14.1 image's in that one line. Grype on the saved archive, with a document
generated from vex/decisions.yaml as it is after the entry above and `--ignore-states not-fixed,wont-fix
--fail-on high`: "No vulnerabilities found", exit 0 - CVE-2026-105712 is gone and GO-2026-6813 is suppressed.
Before, on the 4.14.1 archives with the released document: the two rows, exit 0. linux/amd64 was not built; the
repositories serve the build for it and the upgrade was tried in the amd64 base (above). tests/container_reproducible.test.py,
tests/verify_rpm_update.test.py (20) and tests/vex.test.py (66) pass; tests/run-all.sh was not run.

## 2026-12-18 - the round before the next release: every ecosystem to its newest release past the seven days (Electron 45.7.0, both npm locks, the Python lock, the Caddy build's modules, pip, CPython 3.14.11 for the installers, codeql-action, the workflow tools); base image ubi9-minimal 9.9-1797315903 through the security lane at 2.6 days (gnupg2, RHSA-2026:113965) - `SECURITY_LANE_EVRS` is empty again

Checked from 21:46 UTC on 2026-12-17 (the morning of 2026-12-18 where the maintainer is; the seven-day line:
2026-12-10 21:46 UTC; the lane's two-day line: 2026-12-15 21:46 UTC), on branch deps/round-2026-12-18 from main
at e188aa23 (4.14.2). One thing went through the security lane, the base image (below); everything else is
older than seven days, counted to the hour from its publish time on the registry (npm's `time`, PyPI's upload
time, the Go proxy's `.info`, the GitHub release, Red Hat's catalogue), and OSV lists no advisory for any
version taken. `.npmrc` still says `min-release-age=7` and every npm install ran under it; the pip lock was
resolved with its seven-day cutoff (releases up to 2026-12-10 00:00 UTC), so backend/cooldown-exceptions.txt is
unchanged. No major was taken and nothing held was moved. One commit per ecosystem.

| Package | From | To | Published (UTC) | Age at the check | Lane |
|---|---|---|---|---|---|
| electron | 45.6.1 | 45.7.0 | 2026-12-09 16:50 | 8.2 days | ordinary |
| js-yaml | 5.5.1 | 5.6.0 | 2026-12-09 16:32 | 8.2 days | ordinary |
| lucide-react | 1.88.0 | 1.89.0 | 2026-12-08 06:14 | 9.6 days | ordinary |
| marked | 18.4.0 | 18.4.1 | 2026-12-08 04:21 | 9.7 days | ordinary |
| playwright-core (tests only) | 1.65.2 | 1.66.0 | 2026-12-10 19:57 | 7.1 days | ordinary |
| vite, with rolldown | 8.4.1, 1.3.4 | 8.4.2, 1.4.0 | 2026-12-08 08:02, 2026-12-02 13:28 | 9.6, 15.3 days | ordinary |
| the rest of package-lock.json (165 more names, listed below) | | | the youngest 2026-12-10 17:57 | 7.2 days and more | ordinary |
| jacarium-central/package-lock.json (11 names, listed below) | | | the youngest 2026-12-10 11:38 | 7.4 days and more | ordinary |
| openai | 3.65.0 | 3.66.0 | 2026-12-07 20:10 | 10.1 days | ordinary |
| anthropic | 2.17.0 | 2.19.0 | 2026-12-09 18:49 | 8.1 days | ordinary |
| google-genai | 3.7.0 | 3.8.0 | 2026-12-08 03:14 | 9.8 days | ordinary |
| boto3, botocore | 1.44.18 | 1.44.22 | 2026-12-09 20:19 | 8.1 days | ordinary |
| google-api-python-client | 2.202.0 | 2.204.0 | 2026-12-08 15:56 | 9.3 days | ordinary |
| google-auth | 2.63.2 | 2.63.4 | 2026-12-08 21:07 | 9.0 days | ordinary |
| google-api-core (indirect) | 2.45.0 | 2.46.0 | 2026-12-07 19:50 | 10.1 days | ordinary |
| filelock (indirect; also the COPR job's requirements, there from 4.3.3) | 4.3.2 | 4.4.1 | 2026-12-09 04:12 | 8.8 days | ordinary |
| hf-xet (indirect) | 1.8.0 | 1.8.2 | 2026-12-08 15:25 | 9.3 days | ordinary |
| httpx2, httpcore2 (indirect) | 2.17.0 | 2.18.1 | 2026-12-07 12:51 | 10.4 days | ordinary |
| idna (indirect) | 3.20 | 3.21 | 2026-12-04 01:41 | 13.9 days | ordinary |
| mmh3 (indirect) | 5.3.1 | 5.3.2 | 2026-12-03 12:09 | 14.4 days | ordinary |
| opentelemetry-api (indirect) | 1.45.3 | 1.46.1 | 2026-12-04 21:25 | 13.0 days | ordinary |
| protobuf (indirect) | 7.36.2 | 7.37.0 | 2026-12-09 16:24 | 8.2 days | ordinary |
| pip (the image's pinned pip) | 26.3 | 26.3.1 | 2026-12-10 06:47 | 7.6 days | ordinary |
| CPython for the installers (`PYTHON_VERSION`, build.yml) | 3.14.10 | 3.14.11 | 2026-12-08 15:41 | 9.3 days | ordinary |
| golang.org/x/net (Caddy build) | v0.64.0 | v0.65.0 | 2026-12-09 17:49 | 8.2 days | ordinary |
| golang.org/x/crypto (Caddy build) | v0.60.0 | v0.61.0 | 2026-12-09 16:39 | 8.2 days | ordinary |
| github.com/go-chi/chi/v5 (Caddy build) | v5.4.0 | v5.5.0 | 2026-10-14 13:20 | 64 days | ordinary; it fixes GO-2026-6824 / CVE-2026-118681 / GHSA-rqrp-8cg2-5958 |
| github.com/go-jose/go-jose/v4 (Caddy build) | v4.1.6 | v4.1.9 | 2026-11-05 17:21 | 42 days | ordinary |
| github.com/klauspost/compress (Caddy build) | v1.20.2 | v1.20.5 | 2026-11-19 20:46 | 28 days | ordinary |
| OpenTelemetry (Caddy build): the set, the OTLP log exporters, the Prometheus exporter | v1.47.0, v0.23.0, v0.69.0 | v1.48.0, v0.24.0, v0.70.0 | 2026-12-03 21:50 | 14.0 days | ordinary |
| otelhttp instrumentation (Caddy build) | v0.72.0 | v0.73.0 | 2026-12-05 15:14 | 12.3 days | ordinary |
| ubi9-minimal (both stages) | 9.9-1796881798 | 9.9-1797315903 | pushed 2026-12-15 07:09 | 2.6 days | **security**: RHSA-2026:113965 / CVE-2026-105712 (gnupg2) |
| github/codeql-action | 4.39.5 | 4.39.6 | 2026-12-09 11:04 | 8.5 days | ordinary |
| syft (workflow tool) | 1.55.0 | 1.57.2 | 2026-11-16 20:05 | 31 days | ordinary |
| grype (workflow tool) | 0.121.0 | 0.122.1 | 2026-11-18 14:14 | 29 days | ordinary |
| cosign (workflow tool) | 3.1.3 | 3.1.6 | 2026-11-25 22:06 | 22 days | ordinary |
| scorecard (workflow tool) | 5.6.0 | 5.7.0 | 2026-11-19 03:18 | 29 days | ordinary |
| osv-scanner (workflow tool) | 2.7.0 | 2.7.1 | 2026-11-09 04:15 | 39 days | ordinary |

Already the newest, nothing to take: Node.js 26.15.0 for the image and `.nvmrc` (26.15.1 is of 2026-12-17), the
`node:26.15.0-bookworm-slim` digest (the tag still names the pinned manifest list), Go 1.27.5 (1.28rc1 is a
pre-release), Caddy 2.11.9, actions/checkout 7.0.1, setup-node 7.2.0, setup-python 7.1.0, upload-artifact
7.0.2, download-artifact 8.0.2, attest-build-provenance 4.2.2, attest 4.2.2, ossf/scorecard-action 2.6.0,
actionlint 1.7.12, slsa-verifier 2.7.1, and every direct Python pin not named in the table or under "Left".

**npm, one commit.** `npm update` in the root project and in jacarium-central, under `min-release-age=7`,
after the six pins in package.json were raised; the lock files were then read entry by entry against the
registry: no version in either is younger than seven days, no package gains an install script, and the root
lock goes from 930 entries to 916 (838 package names to 837). `npm ls --all` is clean, `npm audit signatures`
answers 840 packages with verified registry signatures and 199 with verified attestations, and `npm audit`
lists the same twelve dev-only tar / glob findings as before, each with its decision
(tests/npm-audit-clean.test.mjs). Earlier rounds moved the packages Dependabot named and what those pulled
in; this one re-resolved the whole tree, which is why so many names move at once.

- **Electron 45.7.0**: the same publishing account, the registry signatures, no install script (the binary is
  fetched by `install.js` on first use and checked against the package's checksums.json); Chromium
  156.0.8078.129 and Node.js 24.23.0, as 45.6.1 (read from the binary: `process.versions`). OSV lists no
  advisory for 45.6.1 or 45.7.0. `node scripts/fetch-spellcheck-dictionaries.mjs --repin` at the default seven
  days: the asset of 2026-12-09 15:37 UTC, 8.3 days old, a new zip digest (`2f6af2fe…`, GitHub's digest and
  the package's checksums.json agree), every file inside byte for byte the 45.6.1 pin's
  (docs/security/spellcheck-dictionaries.md). docs/DESKTOP.md names 45.7.0.
- **@electron/get 5.0.0 -> 5.1.0** (2026-07-27, provenance as before) came with the re-resolution and turned
  the tar provenance guard red, as it is meant to: the guard is bound to the versions whose download and
  extraction code was read (tests/helpers/audit-exceptions.mjs, `TAR_REVIEWED_VERSIONS`). The two installed
  trees were diffed: `dist/index.js` and `dist/utils.js` alone differ, by one early refusal -
  `downloadArtifact()` throws for win32/ia32 and linux/armv7l from Electron 44 on, before anything is
  downloaded (`isOfficialDropped32BitDownload`, which only parses the version with semver, a dependency it
  already had). The download, the cache, `validateArtifact()` and its sumchecker call are byte for byte
  5.0.0's, and the package still extracts nothing itself. `TAR_REVIEWED_VERSIONS` names 5.1.0, with the
  reading in the comment above it; the guard's own checks of that code pass. **For the maintainer to look
  at**: this is the one review in this round that moves a guard.
- **vite 8.4.2** raises **rolldown 1.3.4 -> 1.4.0** (its range is `~1.4.0` now; provenance for both, the same
  workflows); `npm run build` passes and tests/bundle-code-splitting.test.mjs (35) still finds the chunk
  graph it asserts.
- **js-yaml 5.6.0, marked 18.4.1, lucide-react 1.89.0, playwright-core 1.66.0**: the same publisher each
  (marked, lucide-react and playwright-core by trusted publishing with provenance, js-yaml by its author's
  account without, as before), no install script, no dependency change. Their notes were not read line by
  line and no tarball was diffed (the ordinary lane does not ask for it, and nothing is downloaded only to
  be looked at); what stands for them is the tests below - yaml-text (55), marked-sanitised-html (8), the
  markdown and icon tests, the Electron tests driven through playwright-core.
- **A new publisher on 42 of the 171 versions that enter the root lock**, each looked up in the registry:
  39 moved to trusted publishing from GitHub Actions (d3 and 29 of its packages from their author's account;
  @babel/runtime, @noble/hashes, encodeurl, graceful-fs, inline-style-parser, on-finished, router,
  style-to-object, use-sync-external-store); **@mixmark-io/domino 2.3.0** (under turndown) was published by
  `martincizek` where 2.2.0 was by `pavel.horal`, and **yargs 17.7.3** by `shadowspawn` where 17.7.2 was by
  the project's `oss-bot` - both are listed maintainers of the package they published; and
  **micromark-util-edit-map 1.0.0** is the one package that is new to the tree (a dependency of
  micromark-core-commonmark 2.0.4, published by micromark's author). In jacarium-central, **accepts 1.3.9**
  and **negotiator 0.6.5** (2026-12-07, under engine.io and socket.io) were published by `blakeembrey` where
  1.3.8 and 0.6.3 were by `dougwilson`; both are listed maintainers. None was verified beyond the registry's
  own record. proxy-from-env and style-to-js leave the tree.

The rest of the root lock, old -> new:

@babel/code-frame 7.29.7 -> 7.29.17; @babel/compat-data 7.29.7 -> 7.29.17; @babel/core 7.29.7 -> 7.29.17;
@babel/generator 7.29.7 -> 7.29.17; @babel/helper-compilation-targets 7.29.7 -> 7.29.17; @babel/helper-globals
7.29.7 -> 7.29.17; @babel/helper-module-imports 7.29.7 -> 7.29.17; @babel/helper-module-transforms 7.29.7 ->
7.29.17; @babel/helper-string-parser 7.29.7 -> 7.29.17; @babel/helper-validator-identifier 7.29.7 -> 7.29.17;
@babel/helper-validator-option 7.29.7 -> 7.29.17; @babel/helpers 7.29.7 -> 7.29.17; @babel/parser 7.29.7 ->
7.29.18; @babel/runtime 7.28.6 -> 7.29.17; @babel/template 7.29.7 -> 7.29.17; @babel/traverse 7.29.7 ->
7.29.18; @babel/types 7.29.7 -> 7.29.18; @codemirror/lang-markdown 6.5.2 -> 6.5.3; @electron-internal/extract-
zip 1.0.5 -> 1.0.11; @electron/get 5.0.0 -> 5.1.0; @eslint-community/eslint-utils 4.9.1 -> 4.10.1; @eslint-
community/regexpp 4.12.2 -> 4.12.4; @iconify/utils 3.1.7 -> 3.1.8; @jridgewell/resolve-uri 3.1.2 -> 3.1.3;
@lezer/common 1.5.4 -> 1.5.7; @lezer/go 1.0.1 -> 1.0.2; @lezer/java 1.2.1 -> 1.2.3; @lezer/javascript 1.5.7 ->
1.5.8; @lezer/lr 1.4.11 -> 1.4.13; @lezer/python 1.1.20 -> 1.1.21; @mixmark-io/domino 2.2.0 -> 2.3.0; @napi-
rs/canvas 1.1.1 -> 1.2.1; @napi-rs/canvas-android-arm64 1.1.1 -> 1.2.1; @napi-rs/canvas-darwin-arm64 1.1.1 ->
1.2.1; @napi-rs/canvas-darwin-x64 1.1.1 -> 1.2.1; @napi-rs/canvas-linux-arm-gnueabihf 1.1.1 -> 1.2.1; @napi-
rs/canvas-linux-arm64-gnu 1.1.1 -> 1.2.1; @napi-rs/canvas-linux-arm64-musl 1.1.1 -> 1.2.1; @napi-rs/canvas-
linux-riscv64-gnu 1.1.1 -> 1.2.1; @napi-rs/canvas-linux-x64-gnu 1.1.1 -> 1.2.1; @napi-rs/canvas-linux-x64-musl
1.1.1 -> 1.2.1; @napi-rs/canvas-win32-arm64-msvc 1.1.1 -> 1.2.1; @napi-rs/canvas-win32-x64-msvc 1.1.1 ->
1.2.1; @noble/hashes 1.8.2 is added beside the version already there; @oxc-project/types 0.160.0 -> 0.161.0;
@rolldown/binding-android-arm-eabi 1.3.4 -> 1.4.0; @rolldown/binding-android-arm64 1.3.4 -> 1.4.0;
@rolldown/binding-darwin-arm64 1.3.4 -> 1.4.0; @rolldown/binding-darwin-x64 1.3.4 -> 1.4.0; @rolldown/binding-
freebsd-x64 1.3.4 -> 1.4.0; @rolldown/binding-linux-arm-gnueabihf 1.3.4 -> 1.4.0; @rolldown/binding-linux-
arm64-gnu 1.3.4 -> 1.4.0; @rolldown/binding-linux-arm64-musl 1.3.4 -> 1.4.0; @rolldown/binding-linux-ppc64-gnu
1.3.4 -> 1.4.0; @rolldown/binding-linux-s390x-gnu 1.3.4 -> 1.4.0; @rolldown/binding-linux-x64-gnu 1.3.4 ->
1.4.0; @rolldown/binding-linux-x64-musl 1.3.4 -> 1.4.0; @rolldown/binding-openharmony-arm64 1.3.4 -> 1.4.0;
@rolldown/binding-wasm32-wasi 1.3.4 -> 1.4.0; @rolldown/binding-win32-arm64-msvc 1.3.4 -> 1.4.0;
@rolldown/binding-win32-x64-msvc 1.3.4 -> 1.4.0; @rolldown/pluginutils 1.1.1 -> 1.1.2; @types/d3-geo 3.1.0 ->
3.1.1; @types/d3-random 3.0.3 -> 3.0.4; @types/d3-selection 3.0.11 -> 3.0.14; @types/d3-shape 3.1.8 -> 3.2.0;
@types/d3-zoom 3.0.8 -> 3.0.9; @types/estree 1.0.8 -> 1.0.11; @types/hast 3.0.4 -> 3.0.5; @types/node
25.5.0/24.12.4 -> 24.19.5; @ungap/structured-clone 1.3.1 -> 1.4.0; acorn 8.18.0 -> 8.19.0; axios 1.20.0 ->
1.22.0; baseline-browser-mapping 2.11.20 -> 2.11.43; brace-expansion 5.0.12 -> 5.1.4; browserslist 4.28.8 ->
4.29.6; caniuse-lite 1.0.30001810 -> 1.0.30001832; ci-info 4.4.0 -> 4.5.0; commander 15.0.0 -> 15.1.0; csstype
3.2.3 -> 3.2.4; cytoscape 3.34.3 -> 3.35.1; d3 7.9.0 -> 7.9.2; d3-array 3.2.4 -> 3.2.5; d3-axis 3.0.0 ->
3.0.1; d3-brush 3.0.0 -> 3.0.1; d3-chord 3.0.1 -> 3.0.2; d3-color 3.1.0 -> 3.1.1; d3-contour 4.0.2 -> 4.0.3;
d3-delaunay 6.0.4 -> 6.0.6; d3-dispatch 3.0.1 -> 3.0.2; d3-drag 3.0.0 -> 3.0.1; d3-dsv 3.0.1 -> 3.0.2; d3-ease
3.0.1 -> 3.0.2; d3-fetch 3.0.1 -> 3.0.2; d3-force 3.0.0 -> 3.0.1; d3-format 3.1.2 -> 3.1.3; d3-geo 3.1.1 ->
3.1.2; d3-hierarchy 3.1.2 -> 3.1.3; d3-interpolate 3.0.1 -> 3.0.2; d3-path 3.1.0 -> 3.1.1; d3-polygon 3.0.1 ->
3.0.2; d3-quadtree 3.0.1 -> 3.0.2; d3-random 3.0.1 -> 3.0.2; d3-scale 4.0.2 -> 4.0.3; d3-scale-chromatic 3.1.0
-> 3.1.1; d3-selection 3.0.0 -> 3.0.1; d3-shape 3.2.0 -> 3.2.1; d3-time 3.1.0 -> 3.1.1; d3-time-format 4.1.0
-> 4.1.1; d3-timer 3.0.1 -> 3.0.2; d3-transition 3.0.1 -> 3.0.2; d3-zoom 3.0.0 -> 3.0.1; electron-to-chromium
1.5.420 -> 1.5.505; elkjs 0.12.1 -> 0.12.2; encodeurl 2.0.0 -> 2.0.3; engine.io-client 6.6.6 -> 6.6.8;
enhanced-resolve 5.27.0 -> 5.27.2; es-object-atoms 1.1.1 -> 1.1.2; es-toolkit 1.52.0 -> 1.53.2; flatted 3.4.4
-> 3.6.1; follow-redirects 1.16.2 -> 1.16.3; form-data 4.0.6 -> 4.0.7; global-agent 4.1.7 -> 4.1.8; graceful-
fs 4.2.11 -> 4.2.12; hast-util-to-jsx-runtime 2.3.6 -> 2.3.7; inline-style-parser 0.2.7 -> 0.2.9; lib0 0.2.117
-> 0.2.120; mdast-util-from-markdown 2.0.3 -> 2.1.0; mdast-util-mdx-jsx 3.2.0 -> 3.2.2; mdast-util-to-hast
13.2.1 -> 13.2.2; mdast-util-to-markdown 2.1.2 -> 2.2.6; micromark 4.0.2 -> 4.0.3; micromark-core-commonmark
2.0.3 -> 2.0.4; micromark-factory-space 2.0.1 -> 2.1.0; micromark-util-edit-map 1.0.0 is new; micromark-util-
types 2.0.2 -> 2.0.3; node-abi 4.40.0 -> 4.43.0; node-releases 2.0.54 -> 2.0.69; object-inspect 1.13.4 ->
1.14.0; on-finished 2.4.1 -> 2.4.2; package-manager-detector 1.8.0 -> 1.10.0; proxy-from-env 2.1.0 leaves; qs
6.16.1 -> 6.17.2; rolldown 1.3.4 -> 1.4.0; router 2.2.0 -> 2.3.0; sax 1.5.0 -> 1.6.1; shell-quote 1.11.0 ->
1.12.0; string_decoder 1.3.0 -> 1.4.0; stringify-entities 4.0.4 -> 4.0.5; style-mod 4.1.4 -> 4.1.5; style-to-
js 1.1.21 leaves; style-to-object 1.0.14 -> 2.0.2; tapable 2.3.4 -> 2.3.6; tinyexec 1.3.1 -> 1.5.1; tslib
2.9.1 is added beside the version already there; undici 6.29.1/7.30.1 -> 6.29.2/7.30.5; undici-types
7.16.0/7.18.2 -> 7.24.6; unist-util-visit 5.1.0 -> 5.2.0; unist-util-visit-parents 6.0.2 -> 6.1.0; update-
browserslist-db 1.3.2 -> 1.4.0; use-sync-external-store 1.6.0 -> 1.7.0; vfile-message 4.0.3 -> 4.0.4; ws
8.23.0 -> 8.23.2; yaml 2.9.0 -> 2.9.1; yargs 17.7.2 -> 17.7.3.

jacarium-central's lock: @types/node 25.5.0 -> 26.6.12, @types/ws 8.18.1 -> 8.18.2, accepts 1.3.8 -> 1.3.9
and negotiator 0.6.3 -> 0.6.5 (the copies under engine.io and socket.io; express keeps accepts 2.0.0 and
negotiator 1.1.0), encodeurl 2.0.0 -> 2.0.3, object-inspect 1.13.4 -> 1.14.0, on-finished 2.4.1 -> 2.4.2, qs
6.16.1 -> 6.17.2, router 2.2.0 -> 2.3.0, undici-types 7.18.2 -> 8.9.0, ws 8.23.0 -> 8.23.2. 90 entries before
and after. The image's own `npm ci` of both locks (Node.js 26.15.0, npm's cooldown on) passes.

**Python, one commit, no code change.** Six pins in backend/requirements.txt, then
`backend/lock-requirements.sh --upgrade`: 113 pins before and after, sixteen of them move (the six, botocore
with boto3, and nine indirect ones - the table). Every pin of the new lock was looked up: none is younger than
seven days and OSV lists no advisory for any. `pip check` is clean in a venv made the way rebuild.sh makes it
(Python 3.14.7 here). scripts/verify-pypi-release.py was **not** run for these: it downloads both releases to
diff them, which the ordinary lane does not ask for; the upload times are PyPI's and the advisories OSV's.
**pip 26.3.1** replaces 26.3 as the image's pinned pip (deploy/Containerfile,
docs/security/reproducible-builds.md). **CPython 3.14.11** (released 2026-12-08 15:41 UTC; in
actions/python-versions for linux x64 / arm64 and darwin arm64) is the installers' `PYTHON_VERSION` in
build.yml: it ends CVE-2026-119170, the FIPS-mode hashlib regression of 3.14.10 alone, whose `not_affected`
statement in vex/decisions.yaml stays for the releases that shipped 3.14.10. The image runs Red Hat's
python3.14 RPM (3.14.10-1.el9_9 in this build), which floats with the UBI repositories as before.

**The Caddy build's modules, one commit.** Until now a module was named in deploy/Containerfile only when an
advisory asked for it; this round raises each named module to its newest release past the seven days.
`scripts/verify-go-module.sh <module> <version> --min-age-days 7` for each: no red flag. The checksum database
records: x/net v0.65.0 73244077, x/crypto v0.61.0 73238614, chi v5.5.0 68982478, go-jose/v4 v4.1.9 70857064,
klauspost/compress v1.20.5 71780417, otel v1.48.0 72805895, otel/sdk v1.48.0 72805703, otlploghttp v0.24.0
72805823, the Prometheus exporter v0.70.0 72805816, otelhttp v0.73.0 72941681; the hashes `caddy build-info`
prints in the built image are those records'.

- **chi v5.5.0** is the one with an advisory behind it: GO-2026-6824 / CVE-2026-118681 / GHSA-rqrp-8cg2-5958
  (published 2026-12-09), "route context mutation in SupressNotFound middleware", reported against v5.4.0.
  v5.5.0 is of 2026-10-14, so it needs no lane. No VEX decision was written for the releases that carry
  v5.4.0: Grype's table for the 4.14.1 image had no chi row on 2026-12-17 (that day's entries), and whether
  Caddy reaches that middleware was not looked into.
- **x/net v0.65.0** requires **x/crypto v0.61.0** (its go.mod), as v0.64.0 required v0.60.0.
- **OpenTelemetry 1.48.0**: the stdout log exporter is stable with this release and carries the set's own
  version - there is no v0.24.0 of it, and the first build failed on exactly that (`go get` fell back to the
  repository and found no git). Its `go get` line names `${OTEL_VERSION}` now; the two OTLP log exporters
  stay on `OTEL_LOG_EXPORTERS_VERSION` (v0.24.0). The build's last assert - no OpenTelemetry module outside
  the three versions - passes.
- tests/vex.test.py names the new versions in its four Containerfile checks.

**Base image 9.9-1796881798 -> 9.9-1797315903, through the security lane, its own commit.** Pushed 2026-12-15
07:09:30 to 07:09:37 UTC (Red Hat's catalogue, per architecture), 2.6 days old when pinned; seven days on
2026-12-22 07:09 UTC. Manifest list
`sha256:1d62b1883cb801db5602de69e125bc565651709dd454556f13a722b731445820` (amd64
`sha256:79d8f276529e4eadb6ca68a0211dcd7c50ec344be3025208fb1764ee3b7e482e`, arm64
`sha256:924dfeacf742cb8c3ea57dc019fb165ed015b84a7a2e346feb79d1b34c1c91c1`), read from the registry and equal
to the catalogue's. The advisory it is taken for is the one the lane already raised a package for:
**RHSA-2026:113965**, gnupg2 2.3.3-6.el9_9, Low, CVE-2026-105712, released 2026-12-14 05:51:17 UTC - 3.7 days
old at the check (`scripts/verify-rpm-update.sh --advisory RHSA-2026:113965 --no-container
gnupg2-2.3.3-6.el9_9`: no red flag). The entry of 2026-12-17 said the list is to be emptied by the base that
carries the build; this is that base. **What the maintainer should know before keeping this commit**: the
image already had the fixed gnupg2 through `SECURITY_LANE_EVRS`, so the base fixes nothing the image did not
have - the lane is used here to take the same signed build from the base instead of from the repositories,
4.4 days before the base's own seven days. The RPM set of the finished image is the same either way (below).
Dropping the commit leaves 4.14.2's arrangement, which builds.

- **Both architecture variants, pulled by digest** (`rpm -qa` in the old and the new base): 109 packages in
  each; the list differs in exactly one line, the same on amd64 and arm64 - gnupg2 2.3.3-5.el9_7 ->
  2.3.3-6.el9_9 - nothing added or removed. All 107 packages are signed by Red Hat's release key
  (199e2f91fd431d51; the two `gpg-pubkey` entries aside). `rpm -V gnupg2` reports 35 missing paths (28 help
  files under /usr/share/gnupg, 7 units under /usr/lib/systemd/user) and no changed file; the old base
  reports the same 35 lines for its gnupg2, so they are how the minimal image is made.
- **The image signature was verified** as before: `skopeo copy` (1.16.1, in the podman machine) under a policy
  that rejects everything but images signed with the keys in the base's own
  /etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release (the release key, fingerprint 567E 347A D004 4ADE 55BA 8A5F 199E
  2F91 FD43 1D51, and the 2022 key the file also holds) accepts the manifest list and both architecture
  manifests, and the same policy refuses an image from another registry.
- **Two newer builds exist and are not taken, both under the lane's two days**: 9.9-1797412463 (pushed
  2026-12-16 09:53 UTC, 1.5 days; over this one: glibc and its subpackages 2.34-290.el9_9.2 ->
  2.34-290.el9_9.3) and 9.9-1797496055 (pushed 2026-12-17 09:21
  UTC, 0.5 days, `latest`; also libxml2 2.9.13-18.el9_9.1 -> 2.9.13-18.el9_9.2) - package lists from the
  catalogue, neither image pulled. Red Hat's security data lists no RHSA for either build among the 371
  errata released since 2026-12-11, so they may be bug-fix errata, for which the ordinary seven days hold
  (2026-12-23 09:53 UTC and 2026-12-24 09:21 UTC). The repositories already serve glibc 2.34-290.el9_9.3:
  the build here did not raise glibc past the base (the assert on 2.34-290.el9_9.2 passes), but
  `LANE_BASE_EVRS` will fail by name the day a package installed by name requires the newer glibc - as it is
  meant to.

deploy/Containerfile: both `FROM` lines move to the new digest; `SECURITY_LANE_EVRS=""`; `LANE_BASE_EVRS` gains
`gnupg2-2.3.3-6.el9_9`; the comments say when gnupg2 was in the list. tests/container_reproducible.test.py:
the label of the lane check names the base. No VEX decision changes (there is none for gnupg2).

**GitHub Actions and the workflow tools, one commit.**

- **github/codeql-action 4.39.6**: `refs/tags/v4.39.6` is an annotated tag on commit
  `819595899d1cfe1cc8699600736abce75d59edb3` (the commit's signature verified; the release is immutable; its
  notes: "No user facing changes"), read from the repository's public API; codeql.yml, scan.yml and
  scorecard.yml name that commit with `# v4.39.6`. `github/*` is covered by "Allow actions created by
  GitHub".
- **.github/tools.env**: syft 1.57.2, grype 0.122.1, cosign 3.1.6, scorecard 5.7.0 (the version
  scorecard-action 2.6.0 already runs) and osv-scanner 2.7.1, each with the sha256 GitHub reports for the
  release asset (`digest` in the release API), for every platform the file names. What was run on them:
  `.github/scripts/fetch-tool.sh` on macOS arm64 for cosign, syft and grype (the sha256, cosign's own release
  signature, Anchore's signed checksums: all pass), and in a Linux arm64 container for osv-scanner (the
  sha256 and its SLSA provenance pass) and, by the script's own steps short of the extraction, for scorecard
  (the sha256, the line in scorecard_checksums.txt, the SLSA provenance: pass). cosign is a trust root, so
  the new binary's release bundle was also verified with the cosign pinned before (3.1.3, fetched through
  the previous tools.env): "Verified OK". The amd64 and the other macOS digests are the API's and, for
  scorecard, the checksums file's; those binaries were not fetched.
- **The same image through the old and the new pair**: syft 1.55.0 and 1.57.2 catalogue the test image
  identically (515 packages, 504 distinct purls, 4277 files; not one purl differs, so the VEX statements
  still name components as Syft names them), and grype 0.121.0 and 0.122.1 print the same table (below).
- **filelock 4.4.1** in .github/copr/requirements.txt, written by .github/scripts/copr-requirements.py
  (releases before 2026-12-10); the other seventeen pins are unchanged.

**Left, and why.** Too young (the date each becomes seven days old, UTC):

- npm: **electron 45.8.0** (2026-12-23 19:48) and **45.8.1** (2026-12-24 04:34) - 1.1 and 0.7 days old, under
  the lane's floor as well, and OSV names no advisory against 45.7.0; lucide-react 1.90.0 (2026-12-18 06:13)
  to 1.94.0 (2026-12-24 06:11); marked 18.4.2 (2026-12-22 03:30); vite 8.4.3 (2026-12-21 09:25) and 8.4.4
  (2026-12-22 11:32).
- Python: openai 3.67.0 and later (3.72.0: 2026-12-23 22:30), anthropic 2.21.0 (2026-12-21 20:12) and 2.22.0,
  google-genai 3.10.0 (2026-12-22 20:30) to 3.11.1, boto3 1.45.0 (2026-12-21 20:33) to 1.45.3, PyYAML 6.0.5
  (2026-12-22 00:31), flask-socketio 5.7.3 (2026-12-23 00:06), python-socketio 5.19.1 (2026-12-20 00:24) and
  5.20.0, google-auth-oauthlib 1.6.0 (2026-12-22 19:27), google-auth 2.63.6 and 2.63.7 (2026-12-22 19:15),
  fastembed 0.10.0 (2026-12-21 14:10). OSV lists no advisory against any pin they would replace.
- Python, **seven days old by the hour but past the lock tool's cutoff**, which is midnight (2026-12-10 00:00
  UTC): google-genai 3.9.0 (2026-12-10 00:04), anthropic 2.20.0 (18:10), selenium 4.55.0 (18:44), google-auth
  2.63.5 (20:53), google-api-python-client 2.204.1 (21:31). `backend/lock-requirements.sh` takes them from
  2026-12-18 00:00 UTC; they were not forced past it.
- Go: klauspost/compress v1.21.0 (2026-12-20 19:28), x/crypto v0.62.0 (2026-12-22 17:53); no advisory.
- Images: the two newer ubi9-minimal builds (above); `golang:1.27.5-alpine` was rebuilt (the tag pushed
  2026-12-17 19:23 UTC; its arm64 and amd64 images are of 2026-12-16 04:22 and 07:22 UTC, seven days on
  2026-12-23) - the pinned digest is the Go 1.27.5 image of 2026-12-08 and stays; Node.js 26.15.1
  (2026-12-17, not a security release; 2026-12-24).
- Actions and tools: codeql-action 4.39.7 (2026-12-21 18:03), syft 1.58.0, grype 0.124.0, cosign 3.1.7,
  osv-scanner 2.8.0 (2026-12-23 and 2026-12-24).

Majors, not taken:

- **@eslint/js 10.0.1** (eslint itself is 10.16.0 already): `js.configs.recommended` in eslint.config.js
  changes with it; a lint run decides.
- **globals 17.15.0**: the `globals.browser` and `globals.node` sets eslint.config.js spreads; a lint run
  decides, with @eslint/js.
- **concurrently 10.1.0** and **wait-on 9.5.1**: both are the `electron:dev` script alone; nothing tests that
  script, so it has to be started by hand.
- **asn1js 4.1.0** and **pkijs 4.0.1**, together: src/utils/csr.js, src/utils/tools.js and the CSR Generator
  tool; tests/csr-generator.test.mjs is the check.
- **cryptography 51.0.1** (2026-12-04): backend/oidc.py's sealed state cookie and what PyJWT, paramiko and
  google-auth do with it (their ranges have no upper bound); the SSO and SSH tests are the check.

Held: **@codemirror/view** stays at 6.43.15 by the maintainer's word; 6.44.3 (2026-12-10 15:43 UTC, the first
release outside Dependabot's ignore list) is seven days old and was not tried. @lydell/node-pty stays on
1.2.0-beta.18. tar 8 waits for electron-builder. **copr-cli** stays at 2.6: 2.9 (2026-11-13, with copr 2.10)
exists, but the generator's own header asks for the release notes first, and only a real COPR build would
show that `buildscm` still works. **The root Containerfile** (the Linux build container of `./rebuild.sh`
without `--no-container`) still says `node:24.18.0-trixie`, unpinned by digest, and its comment says it
matches `.nvmrc`, which has been 26.x for some time; Node.js 24.24.0 (2026-12-07, a security release) exists.
It was left as found: moving it is a decision about that container (Debian 13's Python is 3.13, the lock is
for 3.14), not an update.

**Built and scanned** (linux/arm64, the worktree at the last code commit, `podman build --platform linux/arm64
--format docker --timestamp <the commit's time> -f deploy/Containerfile`, under a test tag of this round):
every assert of the build passes. In the image: gnupg2-2.3.3-6.el9_9 from the base with nothing upgraded at
build time, glibc-2.34-290.el9_9.2, openssl-libs-3.5.10-1.el9_9, rpm-4.16.1.3-45.el9_9, 136 RPMs as in
4.14.2; `node --version` v26.15.0; Python 3.14.10 with pip 26.3.1, openai 3.66.0, anthropic 2.19.0,
google-genai 3.8.0, boto3 1.44.22, google-auth 2.63.4, protobuf 7.37.0; `caddy version` v2.11.9, `caddy
build-info`: go1.27.5, x/net v0.65.0, x/crypto v0.61.0, chi v5.5.0, go-jose/v4 v4.1.9, klauspost/compress
v1.20.5, every go.opentelemetry.io/otel module at v1.48.0, v0.24.0 or v0.70.0, otelhttp v0.73.0. The gate on
the saved archive - Grype 0.122.1, database built 2026-12-17 06:19 UTC, `--vex
vex/jacarium-4.14.2.openvex.json --ignore-states not-fixed,wont-fix --fail-on high` - **passes, exit 0**; one
row is left, not gating: go-jose/v3 v3.0.5 GO-2026-6813 (severity "Unknown"). The 4.14.2 document has the
statement of 2026-12-17 for it, but for the product `pkg:oci/jacarium?tag=4.14.2`, which a test tag is not, so
it is not applied here. Grype 0.121.0 on the same archive: the same row, exit 0. No row for chi, gnupg2 or any module
raised here. linux/amd64 was **not** built (an emulated build is an hour of full load beside other work on
this machine); the amd64 base was compared and its signature verified (above), and the Go module versions
do not depend on the architecture.

**Tests.** tests/run-all.sh was **not** run (the round's brief; the release runs it on its own commit). Each
test below ran alone in the worktree, with its own node_modules and venv, `CSC_IDENTITY_AUTO_DISCOVERY=false`
and its own dev-server port; the number is its PASS lines, and every one of them exits 0 unless it says
otherwise. `npm run lint` and `npm run build` pass.

- Versions, locks and guards: npm-audit-clean (63), audit-mitigations (17), app-version-consistency (20),
  terminal-native-module (24), urgent-dep-update (49), scripts (44), release-command (37), semver-versions
  (18), whats-new-from-git (43), requirements_lock_consistency (1), cooldown_exceptions (21),
  bundled_python_version (9), verify_rpm_update (20), verify_pypi_release (34), verify_go_module (14).
- Image, VEX and workflows: container_reproducible (19), vex (66), apply_vex (12), github_workflows (169),
  backfill_release_bundles (14), copr_assets (21), release_sign (23), version_and_downloads (30),
  self-hosting-examples (64), deploy-podman-machine (17), home-server-version (15).
- Electron 45.7.0, driven for real: electron-spellcheck-live (6), run-terminal-electron (52),
  editor-codemirror-electron (18), documents-mermaid-live (109), documents-code-highlight-live (63),
  pdf-export-electron (52), documents-files-electron (76), help-menu-electron (11), electron-profile-launch
  (10); and without a window: about-runtimes (25), about-credits-licences (33), electron-spellcheck-dictionaries
  (64), electron-spellcheck-menu (29), electron-package-files (4).
- The packages that moved, in Node: express5-servers (39), marked-sanitised-html (8), yaml-text (55),
  bundle-code-splitting (35), diagnostics-icons (132), icon-scale (9), ai-chat-markdown-rendering (22),
  markdown-callouts (28), markdown-doc-links (46), markdown-file-links (64), documents-code-highlight (185),
  documents-mermaid-preview (57), mermaid-dark-label-contrast (35), mermaid-svg-export (53),
  editor-codemirror-surface (52), csr-generator (23), json-to-interface-quicktype-languages (50),
  pdf-export-toc (17), pdf-export-main (37), pdf-export-fonts (27), central-sync-fanout-and-chat (19),
  central-yjs-write-permissions (25), central-games-auth-and-cors (42), central-account-ticket (47),
  yjs-sync-rooms-eviction (23), sync-engine (32).
- The packages that moved, in Python (the venv from the new lock): ai_sdk_wire (53), anthropic_sdk_params
  (33), ai_chat_timeout (12), ai_chat_gemini (20), ai_chat_tokens (17), ai_models_defaults (8),
  browser_backend_routes (71), client_error_messages (53), flask_compress_responses (24),
  gcal_token_permissions (11), google_calendar_auth (19), proxy_mode_hardening (6), rag_doc_id_validation
  (54), rag_followup_query_pollution (14), rag_relevance_filtering (39), rag_anaphoric_followup_wrong_case
  (18), rag_followup_history (19), settings_reserved_keys (43), settings_scope_backend (35),
  accounts_isolation (29), markdownify_output (17), socket_origin (21), sync_store (27), ssh_ai_chat_injection
  (8).
- Also run, though no dependency of theirs moved by name: google-calendar-optional (55), settings-scope-ui
  (53), reading-aids (70), brand (53). **deploy-to-host: 107 of 107** on the finished tree (the image built from
  this branch, deployed into the podman machine, updated, rolled back). Its first run was 106 of 107: "a re-run
  with a rebuilt image succeeds without building" failed because this round's own edits to tracked files
  (.github/tools.env, the COPR requirements, the Python lock) landed while it ran, and the script's inputs
  hash is over the content of the tracked files. The test's builds call deploy/prune-images.sh as every
  deploy build does (untagged images with this project's label only).
- Skipped by the tests themselves: everything that needs a Chromium for playwright-core (ai-chat-formatting,
  markdown-callouts-ui, and one check each in diagnostics-icons, scripts and about-credits-licences), a
  packaged app (electron-second-instance, one check each in electron-package-files and
  electron-spellcheck-dictionaries) or a frozen backend (one check in bundled_python_version).
- **Not run, not verified**: tests/smoke-boot-after-dep-update.mjs (it wants port 5173, which belongs to the
  maintainer's checkout); a packaged build of any platform (`./rebuild.sh` is the release's); the workflows
  themselves (nothing was pushed - the new tool pins and the codeql-action commit run for the first time in
  CI); shellcheck on the scripts (not installed here); the linux/amd64 image.

## 2026-12-20 - the Python round for the next release: six direct pins and the lock through the ordinary lane (anthropic 2.20.0, google-genai 3.9.0, boto3 1.44.23, selenium 4.55.0, google-auth 2.63.5, google-api-python-client 2.204.1; releases up to 2026-12-13 00:00 UTC); nothing through the security lane

Checked from 01:22 UTC on 2026-12-20 (the lock tool's seven-day cutoff: 2026-12-13 00:00 UTC, midnight; the
lane's two-day line: 2026-12-18 01:22 UTC), on branch deps/python-2026-12-20 from main at f5979fa2 (after
4.15.0). Python packages only: backend/requirements.txt and backend/requirements.lock. Every version taken is
older than seven days by PyPI's upload time and was resolved by `backend/lock-requirements.sh --upgrade` under
its cutoff. OSV (api.osv.dev, the 113 pins of the lock before and after) lists **no advisory** for any version
held, so nothing was eligible for the security lane and backend/cooldown-exceptions.txt is unchanged. No major
was taken. No code change.

| Package | From | To | Published (UTC) | Age at the check | Lane |
|---|---|---|---|---|---|
| anthropic | 2.19.0 | 2.20.0 | 2026-12-10 18:10 | 9.3 days | ordinary |
| google-genai | 3.8.0 | 3.9.0 | 2026-12-10 00:04 | 10.1 days | ordinary |
| boto3, with botocore | 1.44.22 | 1.44.23 | 2026-12-10 20:18 | 9.2 days | ordinary |
| selenium | 4.54.0 | 4.55.0 | 2026-12-10 18:44 | 9.3 days | ordinary |
| google-auth | 2.63.4 | 2.63.5 | 2026-12-10 20:53 | 9.2 days | ordinary |
| google-api-python-client | 2.204.0 | 2.204.1 | 2026-12-10 21:31 | 9.2 days | ordinary |
| google-api-core (indirect) | 2.46.0 | 2.46.1 | 2026-12-10 20:52 | 9.2 days | ordinary |
| python-engineio (indirect) | 4.15.2 | 4.15.3 | 2026-12-11 17:09 | 8.3 days | ordinary |
| idna (indirect) | 3.21 | 3.22 | 2026-12-10 23:00 | 9.1 days | ordinary |
| flatbuffers (indirect) | 25.12.19 | 26.12.11 | 2026-12-12 03:56 | 7.9 days | ordinary |
| filelock (indirect) | 4.4.1 | 4.5.2 | 2026-12-12 17:44 | 7.3 days | ordinary |
| soupsieve (indirect) | 4.1.4 | 4.1.5 | 2026-12-12 18:35 | 7.3 days | ordinary |

flatbuffers numbers its releases by date (25.12.19 -> 26.12.11 is its next release, not a major in the
SemVer sense); it comes in through onnxruntime, whose range allows it.

**What the versions change, for us.** Read from the upstream changelogs and from a file diff of the installed
packages (the venv of the previous lock against the venv of this one).

- anthropic 2.20.0: Project tags in the Admin API, Project filtering and grouping in the usage and cost
  reports, `delivery_health.traces` on beta telemetry destinations, a new beta header value
  (`ce-project-tags-2026-10-09`) and the error classes that go with the tags. The diff touches only
  `resources/**/organization/**`, `types/**`, `_error_classes.py` and `_version.py`: `_base_client.py`,
  `_client.py`, `_constants.py`, the Messages resource, `lib/vertex` and `lib/bedrock` are byte-identical -
  the request parameters, the `x-api-key` header, the `anthropic-version` default and the proxy handling are
  as in 2.19.0.
- google-genai 3.9.0: `cache_control` on `GenerateContentConfig` (Gemini Developer API only; we do not set
  it), `language_code` on transcriptions, `Agent.environment`, request-level cache control for Interactions,
  and sensitive fields redacted in the `repr`/`str` of the `_gaos` models (agents, interactions, credentials,
  webhooks - none of which backend/ai_chat.py uses). `_api_client.py` is byte-identical: the base URL, the
  API version (the API-key client still names v1beta itself), the `x-goog-api-key` header and the proxy
  handling are unchanged.
- openai: not moved (3.66.0 is still the newest release under the cutoff; 3.70.0 is of 2026-12-16).
- selenium 4.55.0: CDP v157-v159, local BiDi event listeners, the W3C "unknown method" error mapped to
  `UnknownMethodException`, an explicitly empty `env` kept in `Service`, the service's resources cleaned up
  after the shutdown command. backend/url_fetch.py builds `Service(ChromeDriverManager().install())` with no
  `env`, so nothing changes for it.
- python-engineio 4.15.3: no "Session is disconnected" errors in the log for a POST to a session that is
  gone, and "Static files: do not allow directory traversal on Windows". The second is a fix with no advisory
  id (none on OSV); the backend does not hand `static_files` to Socket.IO, so it was not exposed, and the
  version is past the seven days in any case.
- google-auth 2.63.5, google-api-core 2.46.1, google-api-python-client 2.204.1: stricter parsing of the host
  when deciding whether a URL is a googleapis.com host (backslashes, control characters, white space, a
  trailing dot, non-ASCII), SPIFFE workload certificate polling, a mutual-TLS error raised when the default
  client certificate source has no certificate. The Calendar client goes to www.googleapis.com with OAuth
  user credentials and no client certificate.
- soupsieve 4.1.5 (`:lang()` from a `content-language` pragma, radio groups, an escape at the end of a
  selector), idna 3.22 (the Bidi rule across labels in the incremental codec), filelock 4.5.2, boto3/botocore
  1.44.23 (service models, `auth.py`): nothing the backend calls differently.

scripts/verify-pypi-release.py was **not** run: nothing went through the security lane, which is what its
checks belong to.

**The container's install.** `pip install --dry-run --only-binary=:all: --python-version 3.14 --uploaded-prior-to=P7D
-r backend/requirements.txt -c backend/requirements.lock` for manylinux aarch64 and x86_64 (pip 26.3.1)
resolves to 109 packages on each, every one at the lock's version, with a wheel for each. The image itself
was **not** built in this round.

**Left, with the day the lock tool can first take each (its cutoff is midnight UTC, seven days back).**

- python-socketio 5.19.1 (2026-12-13 00:24 UTC): 24 minutes past the cutoff - from 2026-12-21; 5.20.0
  (2026-12-14 12:08) from 2026-12-22. flask-socketio 5.7.3 (2026-12-16 00:06) from 2026-12-24.
- anthropic 2.21.0 (2026-12-14 20:12) from 2026-12-22, 2.22.0 (12-16 16:42) from 2026-12-24, 2.23.0 (12-18
  18:43) from 2026-12-26.
- openai 3.70.0 to 3.72.0 (2026-12-16) from 2026-12-24; 3.73.0, 3.74.0, 3.74.1 (2026-12-18) from 2026-12-26.
- google-genai 3.10.0 (2026-12-15 20:30) from 2026-12-23; 3.11.0, 3.11.1 (12-16) from 2026-12-24; 3.12.0
  (12-18 16:51) from 2026-12-26.
- boto3 / botocore 1.45.0 (2026-12-14 20:33) with s3transfer 0.19.4, from 2026-12-22; one a day after it, up
  to 1.45.5 (2026-12-18 23:23) from 2026-12-26.
- google-auth 2.63.6 (2026-12-14 18:37) from 2026-12-22, 2.63.7 (12-15 19:15) from 2026-12-23;
  google-auth-oauthlib 1.6.0 and google-api-core 2.46.2 (12-15 19:27) from 2026-12-23.
- PyYAML 6.0.5 (2026-12-15 00:31) from 2026-12-23.
- Indirect: filelock 4.5.3 (12-13 04:21) from 2026-12-21, 4.6.x from 2026-12-22, 4.7.0 (12-18 23:46) from
  2026-12-26; urllib3 2.8.1 (12-15 06:58) and tqdm 4.70.2 from 2026-12-23; pyparsing 3.3.4 (12-16 03:21) from
  2026-12-24; jiter 0.20.1 / 0.21.0 (12-16, 12-17) and opentelemetry-api 1.46.2 (12-17 10:10) from 2026-12-24
  and 2026-12-25; protobuf 7.37.1 (12-18 21:01) from 2026-12-26; soupsieve 4.1.6 (12-19 16:47) from 2026-12-27.
  None of these fixes an advisory OSV lists for the version held.
- fastembed 0.10.0 (2026-12-14 14:10) from 2026-12-22: a 0.x minor, to be read before it is taken; it decides
  the three below.
- Majors and what holds them: cryptography 51.0.1 (held by decision, as before); tokenizers 1.0.0 (2026-12-15,
  young as well); huggingface-hub 2.7.0 (fastembed 0.9.1 wants `<2.0`); python-dateutil 4.0.0 (botocore wants
  `<3.0.0`). Not majors, held by a dependant's range: loguru 0.8.0 (fastembed 0.9.1 wants `<0.8`), tenacity
  9.2.1 (google-genai 3.9.0 wants `<9.2.0`).
- The Python runtimes were only looked at: CPython 3.14.11 (`PYTHON_VERSION`) and pip 26.3.1 are still the
  newest releases.

**Tests.** tests/run-all.sh was **not** run (the round's brief; the release runs it on its own commit). Each
test below ran alone in the worktree with `CSC_IDENTITY_AUTO_DISCOVERY=false`, on a venv that is a copy of the
desktop venv with `pip install --uploaded-prior-to=P7D -r backend/requirements.txt -c backend/requirements.lock`
run in it (Python 3.14.7; `pip check` clean); the number is its PASS lines, every one exits 0.

- Locks and guards: requirements_lock_consistency (1; the venv matches the lock), cooldown_exceptions (21),
  verify_pypi_release (34), vex (66), bundled_python_version (9), container_reproducible (19), copr_assets
  (21), github_workflows (169).
- The AI SDKs: ai_sdk_wire (53), anthropic_sdk_params (33), ai_chat_timeout (12), ai_chat_gemini (20),
  ai_chat_tokens (17), ai_models_defaults (8), client_error_messages (53), ssh_ai_chat_injection (8).
- Google, selenium, Socket.IO, settings: google_calendar_auth (19), gcal_token_permissions (11),
  browser_backend_routes (71), socket_origin (21), sync_store (27), settings_reserved_keys (43),
  settings_scope_backend (35), parallel_settings (33), proxy_mode_hardening (6), flask_compress_responses
  (24), markdownify_output (17).
- Others that import a package that moved: rag_doc_id_validation (54), rag_followup_query_pollution (14),
  rag_relevance_filtering (39), rag_anaphoric_followup_wrong_case (18), rag_followup_history (19),
  rag_index_consistency (20), accounts_isolation (29), accounts_auth (49), accounts_sso (129),
  accounts_sso_optin (33), account_data_delete (33), accounts_legacy_migration (14),
  ssh_interactive_accounts_auth (7), ssh_interactive_session_binding (16), profile_home_backend (9),
  server_files (153).
- `scripts/licences-python.py --mode venv --lock backend/requirements.lock --strict` on that venv: exit 0, 109
  entries, each at the lock's version.
- Skipped by a test itself: one check in bundled_python_version (no frozen backend).
- **Not run, not verified**: the image build and its scan (no container was built; the dry run above stands in
  for the image's pip step); a packaged build and the frozen backend (PyInstaller); the Node tests (no Node
  dependency moved; about-credits-licences, which reads the Python lock for the licence list, was not run -
  the worktree has no node_modules); a call to a real provider with a real key (the SDK tests talk to a
  loopback server).

## 2026-12-20 - Node.js 26.15.1 for CVE-2026-143945 (Critical, JSON.parse memory corruption in V8 14.6): prepared on a branch; the release is 2.4 days old, the official image 0.9 - under the lane's two days, the maintainer's decision; Electron 45.7.0's V8 does not carry the upstream fix

Checked from 02:26 UTC on 2026-12-20 (the lane's two-day line: 2026-12-18 02:26 UTC), on branch
deps/node-26.15.1 from main at 56358633 (after 4.15.0). The round of 2026-12-18 left 26.15.1 as "not a security
release; 2026-12-24" - true of the release as published. The advisory came after it:
nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability (read 2026-12-20; "last updated
2026-12-17") names **CVE-2026-143945, Critical**: when `JSON.parse()` rejects certain deeply nested malformed
documents, the JSON parser of V8 14.6 leaves the process running with corrupted memory; the SyntaxError is
thrown, try / catch and a framework's body parser do not help. Remote and unauthenticated: a crash, and code
execution reproduced by the Node.js security team against the official 26.15.0 binary (the exploit they
received needed an endpoint that echoes the parsed JSON, that exact binary and no HTTP reverse proxy; they
say these conditions are not a guarantee). Node.js 26 up to 26.15.0 is affected, fixed in 26.15.1; 24 and 22
are not. The fix is the backport of V8 commit c00d450dc609 (nodejs/node #68338).

**Node.js 26.15.0 -> 26.15.1** (`.nvmrc`, the UI stage of deploy/Containerfile; nothing else pins the version:
build.yml reads `.nvmrc`, package.json's `engines` is `>=24.0.0`, no test names 26.15.x, and CHANGELOG.md and
the What's New page name 26.15.0 as what 4.11.0 shipped).

**One red flag: the image is under the lane's two days.** The release is signed 2026-12-17 17:10:58 UTC - 2.4
days old. The official image `docker.io/library/node:26.15.1-bookworm-slim` is not a rebuild of an earlier
push: docker-node's commit for 26.15.1 (e823c16f, the revision in the image's annotations) is of 2026-12-17
17:38 UTC, the amd64 and arm64 images were built 2026-12-19 02:45 and 02:49 UTC and pushed **2026-12-19
05:39:52 UTC - 0.9 days old**; the tag (the manifest list, completed by ppc64le) was last pushed 2026-12-19
08:41:33 UTC. Two days old on **2026-12-21 05:39:52 UTC** (the tag: 08:41:33 UTC); seven days on 2026-12-26.
The entry of 2026-12-11 counted Node.js 26.15.0 from the image's push, so this one is counted the same way:
younger than two days only on the maintainer's explicit decision. **The maintainer made it on 2026-12-20**
(Critical, RCE demonstrated, the central server's JSON body parser runs before any sign-in): merged at 0.9
days of the image's push, before 2026-12-21 05:40 UTC.

**Provenance.** `SHASUMS256.txt`, `.asc` and `.sig` from nodejs.org/dist/v26.15.1 (sha256 of the list
`40b09f614d4a1a82146d7f04754575492c8d705c1531a194617f5ef3368df1d8`): the signature packets name the RSA key
`890C08DB8579162FEE0DF9DB8BEAB4DFCF555EF4`, made 2026-12-17 17:10:58 UTC, the detached and the clear-signed
form both; the clear-signed body is the list. **The signature was not verified**: this machine has no gpg and
no Node.js release keyring (gpg 2.4.4 of the podman machine read the packets against an empty keyring: "Can't
check signature: No public key"), and no key was downloaded for it. The key is in the nodejs/node
README's current list of release keys under Rafael Gonzaga (read 2026-12-20 from a summary of the page, not
verbatim) (the changelog names the releaser, @RafaelGSS; the
release of 26.15.0 was signed by another key, `5BE8A3F6...B168D356`). The image, read from the registry with
skopeo on 2026-12-20: manifest list `sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214`,
the digest Docker Hub lists for the tag (amd64
`sha256:4efb752c7d33702f7c9411ee09342c53b41dacc97fa06620593b20c33521bc7c`, arm64
`sha256:d1aff197736cf157bfd9c3a3a652e2d6b96e1c2bb00f4294343db14884f266ed`, each with its attestation
manifest; ppc64le is also in the list; both configs say `NODE_VERSION=26.15.1`). `/usr/local/bin/node` of the
built arm64 image (sha256 `62ef2e996f2243b00e542354359321a1fad6325906847ae49f6df1db3c2b5f5b`) reports v26.15.1
and V8 14.6.202.34-node.59. **Not compared**: that binary with `bin/node` of `node-v26.15.1-linux-arm64.tar.xz`
(the tarball was not downloaded; its sha256 in the list is
`47740c479c839dec174bfffccda8207540211c4d33031759fa168472f2fa6420`), and the amd64 binary. The macOS arm64
tarball, fetched to run the tests, has the sha256 of the list (`61736b65...9fe6515`) and its `node` is signed
by Apple team HX7739G8FX, as 26.15.0's.

**The diff, from the changelog** (CHANGELOG_V26.md at the tag v26.15.1; the commit list was read, the source
was not diffed). This is a regular patch release, not a security release (`security: false` in
nodejs.org/dist/index.json; the changelog names no CVE): **204 commits**, of which the fix is one - "deps: V8:
cherry-pick c00d450dc609" (#68338). The others:

- 59 `stream` commits, 48 of them the experimental `stream/iter` API (one pull request, #66504); the rest fix
  classic and web streams (compose, pipe, `highWaterMark` 0, a detached `onread` buffer, Utf8Stream);
- fixes in `fs` (12: writev retry position, EROFS from recursive mkdir, `cpSync` through symlinks, error stack
  traces of fs/promises), `http` (4: expired free sockets are not reused, the body chunk length is counted in
  decoded bytes), `http2` (3), `net` (2), `tls` (6: sockets destroyed after fatal errors, session parsing),
  `url` (5), `buffer` (3: `indexOf` offsets), `module` / `esm` (5: source maps, the compile cache under
  coverage), `zlib`, `os`, `util`, `permission`, `child_process`, `sqlite` (7), `quic` (8), `test_runner`,
  `inspector`, `sea`, `vfs`, `dgram`;
- bundled dependencies: ada 4.1.1 (the URL parser), histogram 0.12.1, googletest, inspector_protocol. V8
  stays 14.6.202.34 (the embedder patch level is -node.59), npm 11.21.3, OpenSSL 3.5.10, libuv 1.52.1, zlib,
  the module version 147 (index.json);
- `doc`, `test`, `tools`, `build`, `benchmark`, `meta`.

No commit is marked SEMVER-MINOR or MAJOR; no API is removed. More moves than in a security release, on
paths the central server and the UI build do use (http, net, fs, streams, url); the tests below are the
check.

**What it reaches here.** The Node.js 26 binary of the image runs the UI build (build stage) and the central
server (jacarium-central/server.js) in the runtime image. The central server parses request bodies with
`express.json({ limit: '50mb' })` before any route or authentication, and Socket.IO parses its packets as
JSON: `JSON.parse()` of input from an unauthenticated client is reachable, so every published image from the
move to Node.js 26 (2026-11-04) up to 4.15.0 is affected where the central server is enabled. It listens behind Caddy,
which is a reverse proxy but not the nginx of the advisory's test, and the advisory says a proxy does not
prevent the crash. `.nvmrc` is the Node.js of the build workflow (the UI and the desktop packages are built
with it; nothing built there runs it). The desktop app does not run this binary.

**Electron 45.7.0 (not changed here): its V8 does not have the upstream fix.** The installed package reports
V8 `15.6.75.95-electron.18c05e8c3054c304`, Chromium 156.0.8078.129, Node.js 24.23.0. "Node.js 24 is not
affected" does not carry over: Electron builds its Node.js against Chromium's V8, 15.6, not the 13.6 of the
24.x line. Read from the sources on 2026-12-20: V8 commit c00d450dc609 ("[json] Encapsulate continuation
stack in JsonContinuations", `Fixed: 567483993`) landed on V8's main on 2026-10-01 and changes
`src/json/json-parser.cc` and `.h`. At the tag 15.6.75.95 (2026-11-30; the `v8_revision` of Chromium
156.0.8078.129) `json-parser.h` is byte-identical to the file **before** that commit and `json-parser.cc`
differs from it in four lines elsewhere (a heap-number allocation call); there is no `JsonContinuations`
class. None of the 70 patches Electron 45.7.0 applies to V8 (`patches/v8` at the tag v45.7.0) touches
`src/json/`. So the JSON parser in the desktop app is the code the fix replaced. **Not established**: that
the flaw is reachable in 15.6 as it is in 14.6 (the advisory speaks of V8 14.6 and of Node.js only; no
Electron or Chromium advisory was looked for), and which Electron release carries the fix. The desktop app
parses JSON it does not write - the home and central servers' answers and socket messages, imported files -
in a renderer and in the main process. To decide with the maintainer; nothing in the VEX or osv-scanner.toml
is changed for it.

**Built and tested.** The arm64 image from this branch (`localhost/jacarium-node26151:arm64`, removed after;
no `--no-cache`: the UI stage was built in full; the Python and Caddy stages and the runtime stage's first
nine steps came from the cache, as their inputs did not change): `node --version` is v26.15.1 and `/app/node-version` says the same; the UI builds under it and both `npm ci` pass.
Grype 0.121.0, database of 2026-12-19 06:18 UTC, with `vex/jacarium-4.15.0.openvex.json`:

- the release's gate (`--ignore-states not-fixed,wont-fix --fail-on high`), the archive saved under a tag
  the VEX's product matches (`.../jacarium:4.15.0-arm64`): **exit 0, "No vulnerabilities found"**;
- without the state filter (`--fail-on high` alone): exit 2 on the seven High findings that have no fix
  (krb5-libs CVE-2026-137717 and CVE-2026-144715, shadow-utils CVE-2026-150246, expat CVE-2026-76641,
  sqlite-libs CVE-2026-154739 and CVE-2026-154740, python3.14-pip-wheel CVE-2026-136440) - line for line the
  293 findings of the 4.15.0 arm64 image under the same database;
- under the image's own unique tag the VEX's product-scoped statements do not apply and go-jose v3
  (GO-2026-6813 and three GHSA ids, all `not_affected` since 2026-12-17) is listed; that is the tag, not the
  image;
- Grype lists nothing for the Node.js binary, here or in the 4.15.0 image: the scan neither shows
  CVE-2026-143945 nor confirms the fix. The VEX and osv-scanner.toml have no statement for Node.js and are
  unchanged.

**Tests.** tests/run-all.sh was **not** run (the brief; the release runs it on its own commit). Each test
below ran alone in the worktree under **Node.js 26.15.1** (the nodejs.org macOS arm64 build, first on PATH;
not installed) with CoW clones of both node_modules and of the desktop venv (Python 3.14.7); the number is
its PASS lines, every one exits 0.

- Versions and guards: app-version-consistency (20), urgent-dep-update (49), about-runtimes (11),
  self-hosting-examples (64), container_reproducible (19), cooldown_exceptions (21), github_workflows (170),
  bundled_python_version (9), vex (66).
- The servers on Express 5: express5-servers (39), central-account-ticket (47), central-cert-pinning (29),
  central-enrollment-secret (34), central-error-ids (29), central-game-pages-prefix (51),
  central-games-auth-and-cors (42), central-identity-reown (25), central-sync-fanout-and-chat (19),
  central-sync-forged-ownership (24), central-sync-write-member (32), central-untrusted-keys (58),
  central-yjs-write-permissions (25).
- Skipped by a test itself: the jsdom part of about-runtimes (jsdom is not installed), one check in
  bundled_python_version (no frozen backend).
- **Not run, not verified**: home-server-version, central-provided-url and central-status-settings (they
  stop at "Missing dependency" - jsdom and fake-indexeddb are not in node_modules and were not installed);
  tests/container-deploy.test.mjs (the image driven over HTTPS); the amd64 image and its gate; the signature
  on `SHASUMS256.txt` and the key's place in the README; the image's binary against the release tarball; a
  reproduction of the flaw (none was attempted - the fix is taken on the advisory's word and the cherry-pick
  in the changelog); a packaged desktop build.

## 2026-12-22 - electron@45.8.2

Reason: CVE-2026-143945

- electron@45.8.2: installed 45.7.0 -> 45.8.2, 3.9 days old, publisher electron-nightly, signatures 2, provenance none, files 3 changed / 0 added / 275 removed

Checks after the install: .npmrc still min-release-age=7; lockfile: 2 entries changed, all the named packages' own, integrity = registry; npm audit: 9 vulnerabilities; npm audit signatures: ok; test-only packages reinstalled (playwright-core@1.66.0), lockfile untouched


## 2026-12-22 - the round before the next release: the two findings of the public Scan decided (plist GHSA-rwwr-mcmf-whxp, pillow GHSA-rr9w-vmjp-9cg9: both not_affected, each with a code guard); Electron 45.8.2 through the security lane (the V8 JSON parser fix of CVE-2026-143945); base image ubi9-minimal 9.9-1797496055 through the security lane (glibc RHSA-2026:115930, libxml2 RHSA-2026:117416); npm, pip, the Caddy build and CI through the ordinary lane; the ten open Dependabot pull requests

Checked from 02:04 UTC on 2026-12-22 (npm's seven-day line: 2026-12-15 02:04 UTC; the pip lock tool's cutoff:
2026-12-15 00:00 UTC; the lane's two-day line: 2026-12-20 02:04 UTC), on branch deps/2026-12-22 from main at
cbac53b6 (after 4.15.1). Nothing younger than two days was taken, and nothing between two and seven days
without an advisory id. `.npmrc` still says `min-release-age=7`; backend/cooldown-exceptions.txt is unchanged.

**The public Scan (OSV-Scanner over the three lock files) failed on two advisories.** Both are decided in
vex/decisions.yaml, which the Scan job turns into its ignore list (`scripts/vex.py --osv-config`); OSV
(api.osv.dev, every pin of the three locks, 2026-12-22) lists nothing else that has no decision. **The
decisions are written as the maintainer's, as the file's form asks; they were proposed in this round and the
merge of the branch is the decision.**

- **plist 3.1.0, GHSA-rwwr-mcmf-whxp / CVE-2026-124078 (High, CVSS 8.7; reviewed by GitHub 2026-12-21; "fixed
  in 5.0.1"): not_affected, vulnerable_code_not_present. Nothing installed.** plist is in the installer
  tooling alone (`npm ls plist`: electron-builder > app-builder-lib 26.18.0, which pins `3.1.0` exactly, with
  @electron/osx-sign 1.3.3 and @electron/universal 2.0.3; `npm ls plist --omit=dev` is empty; the lock marks
  it dev). The flaw is in `parseBinary()`, the binary property-list parser: shared object references are
  resolved again for every reference, so a crafted binary plist under 200 bytes exhausts memory. That parser
  came with **plist 5.0.0** (2026-05-03, "Added binary plist (bplist00) support ... `parse()` now auto-detects
  binary format" - the project's release notes); the fix (commit ac871e6 in 5.0.1, 2026-11-06) changes
  `src/parse-binary.ts` and its test alone, and 5.1.2 (2026-11-19) calls itself the completion of an
  incomplete fix. The advisory's range is "introduced 0, fixed 5.0.1", which names 3.1.0 by number. The
  installed plist 3.1.0 (2023-07-06) is `lib/parse.js` over @xmldom/xmldom and `lib/build.js` over xmlbuilder
  (with their bundles in `dist/`): no file of it names `parseBinary`, `buildBinary` or `bplist`. The three
  options were weighed:
  - *the parents' newer release*: there is none. app-builder-lib pins plist 3.1.0 in 26.18.0 (`latest`),
    26.18.1 (the `v26` tag) and 27.0.0-alpha.18 (`next`, 2026-12-18); @electron/osx-sign 2.7.2 asks for
    `^3.0.5`, @electron/universal 3.0.6 for `^3.1.0` (registry metadata, 2026-12-22).
  - *an override to plist ^5.0.1*: not taken. It would bring the binary parser into the build tooling for the
    first time, to answer an advisory about that parser; plist 5 is ESM-only (`"type": "module"`, an
    `exports` map) where app-builder-lib calls `require("plist")` and pins the exact version; 5.x moved to
    @xmldom/xmldom 0.9 and skips `null` in `build()`; and plist 6.0.0 / 6.0.1 were published on 2026-12-21,
    hours before this check. Nothing was installed to try it.
  - *a decision with a guard*: taken. `plistBinaryParserGuard` (tests/helpers/audit-exceptions.mjs) is the
    code guard the audit gate asks for before a dev-only High may pass: every installed copy of plist, nested
    ones included, is older than 5 and none of its source files names the binary format; the gate turns red
    the day either stops being true, and when no copy is left. tests/npm-audit-clean.test.mjs exercises it
    against invented trees (5.0.0, 5.0.1, a 3.x that grew a binary parser, a nested 5.x, none) and against
    the installed tree. `npm audit` counts 9 High - plist's chain of parents and tar's - every finding
    dev-only and excepted by a decision and a passing guard (22 advisories: this one and tar's 21).
  osv-scanner.toml (what OpenSSF Scorecard reads beside package-lock.json) is regenerated: 25 entries, the
  new one until 2027-03-22. REMOVE the decision and the guard when the tree holds plist 5.0.1 or later.
- **pillow 13.0.0, GHSA-rr9w-vmjp-9cg9 / CVE-2026-137940 (Moderate, CVSS 5.7; published 2026-12-22 00:26 UTC;
  no fixed release): not_affected, vulnerable_code_not_in_execute_path. Nothing to install.** ImageMath's
  integer division and modulo check for a zero divisor but not for INT32_MIN by -1, which raises a hardware
  exception (SIGFPE): a process that evaluates an ImageMath divide or modulo with a -1 operand over a
  mode-"I" image from an attacker (a crafted TIFF with 32-bit signed samples) is killed. 13.0.0 is the newest
  pillow on PyPI; the fix is on Pillow's main (commit f1d7ae1 of 2026-11-27, six lines in
  `src/_imagingmath.c`, pull request 10641) for **13.1.0, whose milestone is 2027-01-02**. Read on
  2026-12-22: no module under backend/ imports PIL; pillow is in the lock because fastembed requires it
  (`pillow>=12.0.0,<14.0` on Python 3.14) for its image-embedding models, and backend/vector_db.py takes
  `TextEmbedding` alone; in the environment the lock installs, `PIL/ImageMath.py` is the only .py file that
  names `ImageMath` or `_imagingmath` - fastembed's image transforms use `PIL.Image` and numpy, and
  google-genai, lancedb and huggingface-hub name pillow in optional extras alone. The backend
  opens no image with PIL, from a user or otherwise. No mitigation in code was needed (there is no call to
  guard). tests/pillow_imagemath_unused.test.py holds the reason: the backend's imports (by the syntax tree,
  importlib calls included), fastembed's use, the installed packages, and that the decision names the pillow
  version the lock holds - when the lock moves the test asks for the decision to be closed.
  **Recheck: when pillow 13.1.0 is on PyPI** (expected 2027-01-02): through the security lane from two days
  of age (`backend/lock-requirements.sh --past-cooldown pillow==13.1.0`, which runs
  scripts/verify-pypi-release.py; fastembed 0.9.1 allows `<14.0`), or with the lock's ordinary refresh from
  seven; then the decision becomes `fixed` from that release on. The committed osv-scanner.toml carries npm
  decisions only and has no entry for it: OpenSSF Scorecard's scan reads backend/requirements.txt, where
  pillow is not named.

**Electron 45.7.0 -> 45.8.2 through the security lane at 3.9 days** (the entry above this one is the tool's
record: `npm run deps:urgent -- electron@45.8.2 --reason "CVE-2026-143945"`, no red flag; its exit status is
1 because `npm audit` is not empty - the decided dev-only findings). The entry of 2026-12-20 left open which
Electron carries V8 commit c00d450dc609 ("[json] Encapsulate continuation stack in JsonContinuations",
`Fixed: 567483993`), the fix Node.js 26.15.1 backported for CVE-2026-143945. Read from the sources on
2026-12-22:

| Electron | Published (UTC) | Chromium | V8 | `patches/v8/cherry-pick-c00d450dc609.patch` at the tag |
|---|---|---|---|---|
| 45.7.0 | 2026-12-09 16:50 | 156.0.8078.129 | 15.6.75.95 | no (72 files in patches/v8) |
| 45.8.0 | 2026-12-16 19:48 | 156.0.8078.149 | 15.6.75.103 | no (87) |
| 45.8.1 | 2026-12-17 04:34 | 156.0.8078.157 | 15.6.75.113 | no (79) |
| 45.8.2 | 2026-12-18 04:13 | 156.0.8078.159 | 15.6.75.113 | **yes** (80; electron/electron #56392, commit 829b69e8cb of 2026-12-18 01:47 UTC) |

Upstream V8 does not have it in the 15.6 branch: `src/json/json-parser.h` and `.cc` at the tags 15.6.75.103
and 15.6.75.113 are byte for byte those of 15.6.75.95 (sha256 `4e50a806...` and `091e3c08...`), without a
`JsonContinuations` class - so the V8 version alone confirms nothing, and 45.8.0 / 45.8.1 are not the fix.
The patch in 45.8.2's tree is the upstream commit (292 lines; `src/json/json-parser.cc` and `.h`; it adds the
`JsonContinuations` class) and is listed in `patches/v8/.patches`. **45.8.2 is the first stable Electron
with the fix.** Its release notes do not say so - they name only "Updated Chromium to 156.0.8078.159" - and
neither they nor an Electron advisory name the CVE: the lane's advisory id is the Node.js one, for the same
V8 commit; that reading of the lane is for the maintainer to accept or not with the merge.
**Not established**, as on 2026-12-20: that the flaw is reachable in V8 15.6 as it is in 14.6; no
reproduction was attempted, and the patch was not looked for in the binary (`process.versions.v8` of the
installed build is `15.6.75.113-electron.c7ba4130c1049e77`).

- The lane's checks: the same publishing account as 45.7.0 (electron-nightly), two registry signatures, no
  provenance (45.7.0 had none either), 3.9 days old; the package diff is `checksums.json`, the version line
  of `electron.d.ts` and `package.json` - no script, no dependency change. The binary is fetched by
  `install.js` and checked against checksums.json; it reports Electron 45.8.2, Chromium 156.0.8078.159,
  Node.js 24.24.0 (45.7.0: 24.23.0).
- What else moves between 45.7.0 and 45.8.2 (the three releases' notes): crash reports from
  `child_process.fork()` processes on Linux, Chromium 156.0.8078.129 -> .159, Node.js 24.24.0, and 45.8.0's
  backport of 131 changes from ANGLE, Chromium, Dawn, PDFium, Skia and V8 (#56355), which also edits one
  Electron source file (the File System Access permission context). The Chromium fixes were not read one by
  one.
- `node scripts/fetch-spellcheck-dictionaries.mjs --repin --min-age-days 2` (the lane's floor, as on
  2026-11-06 and 2026-11-22): the asset of 2026-12-18 02:18 UTC, 4.0 days old, a new zip digest
  (`f8153bb2...`, GitHub's digest and the package's checksums.json agree), every file inside byte for byte
  the 45.7.0 pin's (docs/security/spellcheck-dictionaries.md). docs/DESKTOP.md names 45.8.2.

**npm through the ordinary lane, one commit.** Six pins raised in package.json and one in
jacarium-central's, then `npm update` in both under `min-release-age=7`. 30 entries of the root lock move and
two leave (esrecurse and @types/esrecurse, which eslint-scope 9.1.3 no longer needs); lib0 in
jacarium-central's. Each new version was looked up in the registry: none younger than seven days, the same
publisher as the version it replaces, provenance where the old one had it, no install script, no new
dependency. `npm ls --all` is clean, `npm audit signatures` passes (212 packages with verified
attestations).

| Package | From | To | Published (UTC) | Age at the check | Lane |
|---|---|---|---|---|---|
| electron | 45.7.0 | 45.8.2 | 2026-12-18 04:13 | 3.9 days | security (CVE-2026-143945) |
| lucide-react | 1.89.0 | 1.91.0 | 2026-12-12 06:14 | 9.8 days | ordinary |
| vite (dev) | 8.4.2 | 8.4.3 | 2026-12-14 09:25 | 7.7 days | ordinary |
| eslint (dev), with eslint-scope 9.1.3 | 10.16.0 | 10.17.0 | 2026-12-11 19:40 | 10.3 days | ordinary |
| prettier | 3.10.2 | 3.10.3 | 2026-12-14 03:00 | 8.0 days | ordinary |
| @types/react (dev) | 19.3.3 | 19.3.4 | 2026-12-14 16:42 | 7.4 days | ordinary |
| @codemirror/lang-yaml, with @lezer/yaml 1.1.0 and @lezer/lr 1.4.14 | 6.1.3 | 6.1.4 | 2026-12-14 10:28 | 7.7 days | ordinary |
| lib0 (root and jacarium-central) | 0.2.120 | 0.2.121 | 2026-12-11 22:09 | 10.2 days | ordinary |
| engine.io-client (indirect) | 6.6.8 | 6.6.9 | 2026-12-11 15:47 | 10.4 days | ordinary |
| indirect, each 7.1 to 10.8 days old | | | | | ordinary |

The last line: @babel/core, generator, helpers, parser and runtime 7.29.19; @codemirror/lang-java 6.0.3;
@lezer/go 1.0.3, html 1.3.14, java 1.2.4, python 1.1.22, xml 1.0.7; acorn 8.19.2; baseline-browser-mapping
2.11.44; caniuse-lite 1.0.30001833; electron-to-chromium 1.5.507; es-toolkit 1.54.0; global-agent 4.1.10;
postcss 8.5.35; xmlhttprequest-ssl 2.1.3. Their notes were not read line by line and no tarball was diffed
(the ordinary lane does not ask for it); the tests below stand for them.

**pip through the ordinary lane.** Five direct pins raised, then `backend/lock-requirements.sh` with
`--upgrade-package` for the eight names that move: 113 pins before and after. OSV lists no advisory for a
version held but pillow's (above), so nothing went through the lane and scripts/verify-pypi-release.py was
not run.

| Package | From | To | Published (UTC) | Age at the check | Lane |
|---|---|---|---|---|---|
| openai | 3.66.0 | 3.69.1 | 2026-12-14 22:08 | 7.2 days | ordinary |
| anthropic | 2.20.0 | 2.21.0 | 2026-12-14 20:12 | 7.2 days | ordinary |
| boto3, with botocore and s3transfer 0.19.4 | 1.44.23 | 1.45.0 | 2026-12-14 20:33 | 7.2 days | ordinary |
| python-socketio | 5.19.0 | 5.20.0 | 2026-12-14 12:08 | 7.6 days | ordinary |
| google-auth | 2.63.5 | 2.63.6 | 2026-12-14 18:37 | 7.3 days | ordinary |
| filelock (indirect) | 4.5.2 | 4.6.0 | 2026-12-14 16:40 | 7.4 days | ordinary |

- python-socketio 5.19.1 ("do not send broadcasts to clients before their connect handler accepted them")
  and 5.20.0 (server options to disable binary packets or limit their attachments, which the backend does
  not set; a documentation section on server security) - from the project's change log. Neither names an
  advisory. flask-socketio 5.7.2 asks for `python-socketio>=5.18.0`.
- openai 3.67.0 to 3.69.1, anthropic 2.21.0, boto3 / botocore 1.45.0, google-auth 2.63.6: their notes were
  not read line by line; the SDK wire tests below talk to a loopback server through each.
- **`--upgrade` was run first and put back**: it also takes **python-dateutil 2.9.0.post0 -> 4.0.0**
  (2026-11-01; botocore 1.45.0 allows `<5`), which drops six and adds tzdata. That is a major, under botocore
  alone, and the maintainer's call; the lock keeps 2.9.0.post0.
- The earlier entry's "openai: 3.66.0 is still the newest under the cutoff" was wrong about the dates: PyPI
  has 3.67.0 of 2026-12-11 19:47 and 3.68.0 of 2026-12-12 04:28 UTC, which the cutoff of 2026-12-13 allowed.

**The Caddy build.** `scripts/verify-go-module.sh github.com/klauspost/compress v1.21.0 --min-age-days 7`:
no red flag (sum.golang.org record 73711471, 2026-12-13 19:28 UTC, 8.3 days, the project's tag at
b2f84ef9). `KCOMPRESS_VERSION=v1.21.0`, its own commit. It is a feature release (zstd and flate encoders, a
new inflate loop, gzhttp) with no advisory; its go.mod has no requirement, so no other module moves.
**Not built**: no image was built in this round, so the build's own asserts (`caddy build-info`) and Caddy's
compressed responses were not exercised - the release's image build and tests/container-deploy.test.mjs are
the check, and dropping the commit leaves 1.20.5. OSV lists nothing for any module named in the
Containerfile or for Go 1.27.5, which is still the newest 1.27; Caddy 2.11.9, x/net 0.65.0, chi 5.5.0,
go-jose 4.1.9 and the OpenTelemetry set are the newest releases.

**Base image 9.9-1797315903 -> 9.9-1797496055, through the security lane, its own commit.** Pushed 2026-12-17
09:21:25 to 09:21:40 UTC (Red Hat's catalogue, per architecture), 4.7 days old; seven days on 2026-12-24
09:21 UTC. Manifest list `sha256:47b58c9be571650bbf7007cd1a8249889cf72c0bfc2b01e62256284911d9d986` (amd64
`sha256:008b61b0de0625f634772628dffce051a20de5eeb00c71f316bf8824c5e7c3c9`, arm64
`sha256:2013dfa58524ec379490135005b9bf782b6ab2cc62d7c888e4adcc5f9fe8741a`), read from the registry and equal
to the catalogue's; the tag `9.9-1797496055` resolves to it (Dependabot names the same image by its other
tag, `1797496119`). The entry of 2026-12-18 found no RHSA for its two changes and left it for the ordinary
seven days; Red Hat's security data names them now:

- **RHSA-2026:115930, glibc 2.34-290.el9_9.3, Important, CVE-2026-146838** (CVSS 7.4): MB_CUR_MAX is 1 for
  the CP1255 character set (and CP1258), so `wcrtomb` / `wcsrtombs` can overflow a buffer sized from it; the
  set is used by the yi_US locale alone. Released 2026-12-15 22:34:28 UTC, 6.2 days old.
  `scripts/verify-rpm-update.sh --advisory RHSA-2026:115930 --no-container` with the five glibc packages: no
  red flag. An Important finding with a fix is what the release's gate fails on (as on 2026-12-11), and the
  repositories already serve this build, so the assert on 290.el9_9.2 would also fail by name the day a
  package installed by name required it.
- **RHSA-2026:117416, libxml2 2.9.13-18.el9_9.2, Moderate**, CVE-2026-137067 / 137068 / 137072 / 137073 /
  137075. Released 2026-12-16 23:22:23 UTC, 5.1 days old. `--advisory RHSA-2026:117416 --no-container
  libxml2-2.9.13-18.el9_9.2`: no red flag.
- **Both architecture variants, pulled by digest** (`rpm -qa` in the old and the new base, then removed): 109
  packages in each; the lists differ in exactly four lines, the same on amd64 and arm64 - glibc,
  glibc-common and glibc-minimal-langpack 2.34-290.el9_9.2 -> .3, libxml2 2.9.13-18.el9_9.1 -> .2 - nothing
  added or removed. All 107 packages are signed by Red Hat's release key (199e2f91fd431d51; the two
  `gpg-pubkey` entries aside). (The catalogue's manifest lists 111 names, glibc-gconv-extra and
  glibc-langpack-en among them, which `rpm -q` in the image does not have.)
- **The image signature was verified** as before: `skopeo copy` (1.16.1, in the podman machine, in a
  temporary directory that was removed) under a policy that rejects everything but images signed with the
  keys in the base's own /etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release accepts the manifest list and both
  architecture manifests, and the same policy refuses an image from another registry.
- deploy/Containerfile: both `FROM` lines move to the new digest; `SECURITY_LANE_EVRS` stays empty;
  `LANE_BASE_EVRS` names glibc / glibc-common / glibc-minimal-langpack 2.34-290.el9_9.3 in place of .2 and
  gains `libxml2-2.9.13-18.el9_9.2`; the comments say why. tests/container_reproducible.test.py: the label of
  the lane check names the base. No VEX decision changes (there is none for either package).
- **Not built, not scanned**: no image was built and Grype is not on this machine, so the image's RPM set
  after `microdnf install`, the `rpm -q` asserts and the gate are the release's to run. Whether the image's
  python3.14 RPM is 3.14.11 was not read for the same reason.

**CI.** github/codeql-action 4.39.6 -> **4.39.7** (2026-12-14 18:03 UTC, 7.3 days; commit
536ab0cf61cdc964bbc218ac93b5274e7c297b2c, the tag's commit by `git ls-remote`), five `uses:` lines in three
workflows. It fixes GHSA-r4rr-x8p7-qv2x - registry and external-repository tokens given to `init` could reach
later steps, debug artifacts or the cache; codeql.yml gives `init` no token, so nothing was exposed here.
The other actions are at their newest releases. .github/tools.env is unchanged: syft 1.58.0 (2026-12-16),
grype 0.124.0, cosign 3.1.7 and osv-scanner 2.8.0 (2026-12-17) are inside their seven days - from 2026-12-23
and 2026-12-24.

**The ten open Dependabot pull requests** (github.com/jacarium/jacarium, read without signing in,
2026-12-22; they are answered here and close with the next export):

| # | Package | From -> to | Where | Target published | Result |
|---|---|---|---|---|---|
| 75 | ubi9-minimal | 9.9-1797315903 -> 1797496119 | deploy/Containerfile | 2026-12-17, 4.7 days | applied, as 9.9-1797496055 by digest, through the security lane |
| 76 | lib0 | 0.2.120 -> 0.2.121 | jacarium-central | 2026-12-11, 10.2 days | applied (and in the root) |
| 77 | openai | 3.66.0 -> 3.68.0 | backend | 2026-12-12, 9.9 days | applied, at 3.69.1 |
| 78 | cryptography | 50.0.2 -> 51.0.1 | backend | 2026-12-04, 17.9 days | major: held by the maintainer's decision, as before |
| 79 | python-socketio | 5.19.0 -> 5.19.1 | backend | 2026-12-13, 9.1 days | applied, at 5.20.0 |
| 80 | the npm group: lucide-react 1.91.0, prettier 3.10.3, eslint 10.17.0 | | root | 2026-12-11 to 12-14 | applied |
| 80 | the npm group: @codemirror/view 6.43.15 -> 6.44.3 | | root | 2026-12-10, 11.4 days | held: pinned at 6.43.15 since 2026-12-04 (6.44.0 - 6.44.2 delete a line break); whether 6.44.3 has the fix was not established, and the editor's live tests need the browsers - the maintainer's call, with a test |
| 81 | pkijs | 3.4.3 -> 4.0.1 | root | 2026-10-27 | major (with asn1js 4.1.0, 2026-11-19): the maintainer's call |
| 82 | @eslint/js | 9.39.5 -> 10.0.1 | root | 2026-02-06 | major: the maintainer's call (with #84) |
| 83 | concurrently | 8.2.2 -> 10.1.0 | root | 2026-12-02 | major: the maintainer's call |
| 84 | globals | 16.5.0 -> 17.15.0 | root | 2026-12-01 | major: the maintainer's call (with #82) |

**Left, with the day each can first be taken.**

- npm: marked 18.4.2 (2026-12-15 03:30 UTC; an hour short at this check) from 2026-12-22 03:30;
  playwright-core 1.66.1 (2026-12-17 23:46) from 2026-12-24 - after it the browsers are to be installed
  (`npx playwright-core install chromium chromium-headless-shell webkit firefox`); js-yaml 5.6.1
  (2026-12-19) from 2026-12-26; dompurify 3.5.2 (2026-12-20) from 2026-12-27. None fixes an advisory OSV
  lists for the version held. **@lydell/node-pty 1.2.0-beta.19** (2026-12-14 18:49, past its seven days) was
  not taken: the pin is exact, with the sha256 of every prebuilt binary compared against Microsoft's own
  package (docs/security/native-modules.md) - a move needs that comparison again, with the tarballs.
- npm majors, the maintainer's call: @eslint/js 10.0.1 with globals 17.15.0, concurrently 10.1.0, wait-on
  9.5.1 (2026-09-29), asn1js 4.1.0 with pkijs 4.0.1, mermaid 13.0.0 (2026-12-16; seven days on 2026-12-23).
- pip: google-genai 3.10.0 (2026-12-15 20:30) from 2026-12-23, 3.11.1 from 2026-12-24, 3.12.0 from
  2026-12-26; PyYAML 6.0.5 (2026-12-15 00:31, 31 minutes past the cutoff) from 2026-12-23; boto3 1.45.1 from
  2026-12-23, one a day up to 1.45.6 (2026-12-21); google-auth 2.63.7 and google-auth-oauthlib 1.6.0
  (2026-12-15) from 2026-12-23; flask-socketio 5.7.3 and openai 3.70.0 to 3.72.0 (2026-12-16) from
  2026-12-24, openai 3.74.1 (2026-12-18) from 2026-12-26; anthropic 2.22.0 from 2026-12-24, 2.23.0 from
  2026-12-26, 2.24.0 (2026-12-21) from 2026-12-29. selenium 4.55.0 and google-api-python-client 2.204.1 are
  the newest. **fastembed 0.10.0** (2026-12-14 14:10, past its seven days) was not taken: its notes change
  batching, thread counts and memory limits of the embedding ("see Upgrade Notes"), and it opens the way to
  huggingface-hub 2 and loguru 0.8 - to be read and tried on the RAG index first, the maintainer's call.
  Majors: cryptography 51.0.1 (held), python-dateutil 4.0.0 (above), tokenizers 1.0.0 and huggingface-hub
  2.x (fastembed 0.9.1's ranges).
- Go: golang.org/x/crypto 0.62.0 (2026-12-15 17:53 UTC), no advisory, from 2026-12-22 17:53 UTC.
- Images: `docker.io/library/golang:1.27.5-alpine` was pushed again on 2026-12-17 19:23 UTC (digest
  `8a75a689...`; the same Go, the build stage only), from 2026-12-24. Node.js 26.15.1 is the newest 26 and
  its image tag has not moved (`91800df0...`, the pin). CPython 3.14.11 and pip 26.3.1 are the newest.
- **tar and glob: no stable path yet.** electron-builder `latest` is still 26.18.0 (app-builder-lib asks for
  tar `^7.5.7` and pins @electron/asar 3.4.1, which has glob 7); 27.0.0-alpha.18 (2026-12-18) has tar
  `^8.0.2` and @electron/asar `^4.3.2` (glob `^14.0.2`) and is a pre-release. @electron/rebuild `latest` is
  4.2.1 (2026-10-06) with node-gyp `^12.2.0`; node-gyp 13.2.0 (2026-12-09) has tar `^8.0.2` and no
  @electron/rebuild release asks for it. Every tar and glob advisory keeps its decision; nothing was
  dismissed or changed.

**Tests.** tests/run-all.sh was **not** run (the brief; the release runs it on its own commit). Each test
below ran alone in the worktree under Node.js 26.15.1 with `CSC_IDENTITY_AUTO_DISCOVERY=false`, a
copy-on-write clone of both node_modules with the installs above run in it, and a clone of the desktop venv
with `pip install --uploaded-prior-to=P7D -r backend/requirements.txt -c backend/requirements.lock` run in it
(Python 3.14.7; `pip check` clean); the number is its PASS lines, every one exits 0 unless said.

- `npm run lint`: clean. `npm run build`: passes (vite 8.4.3).
- Locks, guards and the scripts: npm-audit-clean (72, with the nine checks of the plist guard),
  urgent-dep-update (49), scripts (48), lint-clean (6), app-version-consistency (20), privacy-scan (32),
  requirements_lock_consistency (1), cooldown_exceptions (21), verify_pypi_release (34), verify_go_module
  (14), verify_rpm_update (20), vex (66), apply_vex (12), pillow_imagemath_unused (10, new),
  container_reproducible (19), github_workflows (170), copr_assets (21), bundled_python_version (9).
- Electron 45.8.2: electron-spellcheck-live (6, the app driven for real through playwright-core),
  about-runtimes (25), about-credits-licences (43), electron-spellcheck-dictionaries (62),
  electron-spellcheck-menu (29), electron-package-files (4), terminal-native-module (24).
- The npm packages that moved: bundle-code-splitting (35), yaml-text (55), diagnostics-icons (135),
  express5-servers (39), central-sync-fanout-and-chat (19), central-sync-forged-ownership (24),
  central-sync-write-member (32), self-hosting-examples (64), kube-play-files-run (44), server-files-deploy
  (70).
- The Python packages that moved: ai_sdk_wire (53), anthropic_sdk_params (33), ai_chat_timeout (12),
  ai_chat_gemini (20), ai_chat_tokens (17), ai_models_defaults (8), client_error_messages (53),
  ssh_ai_chat_injection (8), google_calendar_auth (19), gcal_token_permissions (11), socket_origin (21),
  sync_store (27), accounts_auth (49), accounts_isolation (29), browser_backend_routes (71),
  flask_compress_responses (24), ssh_interactive_accounts_auth (7), ssh_interactive_session_binding (16),
  rag_index_consistency (20), server_files (153).
- `scripts/licences-python.py --mode venv --lock backend/requirements.lock --strict` on that venv: exit 0.
- **One failure, not of this round**: icon-scale (8 passed, 1 failed, exit 1) - "the dynamic icon sizes (6)
  are pass-through props or resolve to covered values" names `touch ? 16 : 12` in
  src/components/features/sheets/SheetGrid.jsx. This branch changes no file under src/ and not the test, so
  main at cbac53b6 fails the same way; it is left for the Sheets work it belongs to.
- Skipped by a test itself: shellcheck in scripts (not installed); the fetched dictionaries and the packaged
  app in electron-spellcheck-dictionaries and electron-package-files; one check in bundled_python_version (no
  frozen backend).
- **Not run, not verified**: OSV-Scanner itself (not installed here; the two ids were checked against the
  ignore list `scripts/vex.py --osv-config` writes for the Scan job, and OSV's API was asked for every pin);
  the image build, its scan and tests/container-deploy.test.mjs; a packaged desktop build
  (`electron-builder --mac --dir`) and the frozen backend; the tests that need playwright's browsers; a call
  to a real provider with a real key.


## 2026-12-22 - the majors and the held updates, by the maintainer's decision: @eslint/js 10 with globals 17, concurrently 10 with wait-on 9, cryptography 51, asn1js 4 with pkijs 4, python-dateutil 4, fastembed 0.10 with huggingface-hub 2 and loguru 0.8 (after a trial on a real index), @lydell/node-pty 1.2.0-beta.19 (the binaries compared again), marked 18.4.2; @codemirror/view 6.44.3 tried and still held; mermaid 13 held for a later round

Nothing here went through the security lane: every version taken was at least seven days old when it was
installed (`.npmrc` `min-release-age=7`, `pip --uploaded-prior-to=P7D`, the lock tool's cutoff 2026-12-15 00:00
UTC). On branch deps/majors-2026-12-22 from main at fbb23d10, one commit per group, from 02:42 UTC. The entry
above listed these as "the maintainer's call"; he approved them on 2026-12-22.

| Group | From -> to | Published | What changed here |
| --- | --- | --- | --- |
| @eslint/js, globals (#82, #84) | 9.39.5 -> 10.0.1; 16.5.0 -> 17.15.0 | 2026-02-06; 2026-12-01 | eslint.config.js unchanged. The recommended set of 10 adds `no-useless-assignment` and `preserve-caught-error`: 49 findings, fixed in the code (36 initial values nothing reads are gone, 13 errors thrown from a `catch` carry `{ cause }`); no rule turned off. globals 17.15.1 (2026-12-21) is too young. |
| concurrently, wait-on (#83) | 8.2.2 -> 10.1.0; 7.2.0 -> 9.5.1 | 2026-12-02; 2026-09-29 | The dev launcher only (`electron:dev`, run.sh). Node.js >= 22 and >= 20. No option used here changed. |
| cryptography (#78) | 50.0.2 -> 51.0.1 | 2026-12-04 | 51 deprecates DSA: parsers/mustgather/_certs.py no longer names the dsa module's types and reads a key with that warning silenced. A certificate whose subject holds a non-ASCII IA5String is no longer parsed by the library (reads as "no certificate"). OpenSSL 4.1.1 in the wheels; abi3 wheels for manylinux aarch64 and x86_64 exist. |
| asn1js, pkijs (#81) | 3.1.0 -> 4.1.0; 3.4.3 -> 4.0.1 | 2026-11-19; 2026-10-27 | src/utils/csr.js unchanged; with fixed keys the output of both majors is the same bytes (six RSA requests whole, the signed part of six ECDSA ones, every private key). The jsdom test helper resolved packages from the repository root and handed pkijs the wrong @peculiar/utils: fixed in the helper. pkijs 4.1.0 (2026-12-15) is too young. |
| python-dateutil | 2.9.0.post0 -> 4.0.0 | 2026-11-01 | The lock alone: six 1.17.0 leaves, tzdata 2026.6 comes. Dependants: botocore (`<5`), lance-namespace-urllib3-client; neither uses what 3.0 and 4.0 changed. |
| fastembed | 0.9.1 -> 0.10.0, huggingface-hub 1.33.0 -> 2.7.0, loguru 0.7.3 -> 0.8.0 | 2026-12-14 14:10 UTC; 2026-12-10; 2026-11-11 | httpx and httpcore leave the lock. The fastembed 0.9.1 line leaves cooldown-exceptions.txt. **tokenizers stays 0.23.3**: fastembed 0.10.0 asks for `<1.0`. The trial is below. |
| @lydell/node-pty | 1.2.0-beta.18 -> 1.2.0-beta.19 | 2026-12-14 18:49 UTC | Every binary compared with Microsoft's node-pty@1.2.0-beta.19, identical (docs/security/native-modules.md). |
| marked | 18.4.1 -> 18.4.2 | 2026-12-15 03:30:52 UTC | Seven days old from 03:30:52 UTC on 2026-12-22; installed at 03:55 UTC. Command-line fixes and one list fix. |

**The fastembed trial.** 102 invented documents (24 runbooks, 6 long handbooks, 72 short notes; 108 chunks) and
18 queries, through backend/vector_db.py with BAAI/bge-small-en-v1.5 - the model from this machine's fastembed
cache (a copy of it, `HF_HUB_OFFLINE=1`; nothing was downloaded, and the cache huggingface-hub 1.33 wrote is
read by 2.7.0). Run on macOS arm64 (Python 3.14.7) and, for Linux arm64, in a container of the 4.15.1 image
with 4 CPUs and 4 GB, the three pure-Python wheels installed beside the image's packages, no network.

| | macOS 0.9.1 | macOS 0.10.0 | Linux arm64 0.9.1 | Linux arm64 0.10.0 |
| --- | --- | --- | --- | --- |
| Top 5 of the 18 queries | - | the same chunks in the same order, 18 of 18 (overlap@5 1.00, no rank change) | - | the same, 18 of 18 |
| Cosine, the same text in both versions (108 chunks; 18 queries) | - | >= 0.9999997; 1.0 | - | >= 0.9999936; 1.0 |
| Indexing the 102 documents | 2.1 - 2.6 s | 2.1 - 2.4 s | 3.9 s | 3.4 - 3.6 s |
| Peak memory after indexing | 445 - 448 MiB | 451 - 455 MiB | 391 MiB | 395 MiB |
| One `embed()` over the 108 chunks | 6.0 s, 2,226 MiB | 0.9 - 1.1 s, 509 - 513 MiB | 8.1 s, 2,288 MiB | 1.5 s, 454 MiB |
| One `embed()` over 864 chunks | 49.6 s, 7,576 MiB | 6.2 - 6.9 s, 520 - 523 MiB | did not finish under 4 GB | 10.2 s, 465 MiB |
| A query (median of 15, per query) | 8.4 - 9.0 ms | 9.2 - 10.5 ms | 14.3 ms | 13.5 - 14.0 ms |

An index 0.9.1 built is opened by 0.10.0 as it is (the fingerprint `BAAI/bge-small-en-v1.5`, 384 matches, 108
rows, nothing dropped), answers the 18 queries with the same chunks at the same distances, and takes a new
document. The app's own path - one `embed()` per document - costs the same memory as before; the large drop is
in batches of many chunks (0.10.0 caps a batch at 2048 padded tokens). The timings were taken while other tests
ran on the machine and are within noise of each other; the container is a virtual machine on Apple silicon, not
a Raspberry Pi. The scripts are not in the repository (they need the model); they were kept in the session's
scratch directory.

**@codemirror/view stays at 6.43.15.** 6.44.3 (2026-12-10) was installed in the worktree and the guard of
2026-12-04 run: tests/documents-files-buffers-electron.test.mjs, "text with a line break inserted by the browser
at the end of a large file leaves every other character alone", fails for all four files (and Save All after
it); with 6.43.15 put back the same test passes (62 checks). .github/dependabot.yml now ignores 6.44.3 as well.

**Held, with the time each is seven days old (UTC).**

- **mermaid 13.0.0** (2026-12-16 20:52:04; from 2026-12-23 20:52; no 13.0.x patch yet): a rewrite, held for a
  later round by the maintainer's decision. mermaid stays 12.4.1.
- npm: pkijs 4.1.0 (2026-12-15; npm's `latest` is still 4.0.1), playwright-core 1.66.1 (2026-12-17 23:46; from
  2026-12-24 23:46 - the browsers are to be installed after it), js-yaml 5.6.1 (2026-12-19 01:41; from
  2026-12-26 01:41), dompurify 3.5.2 (2026-12-20 12:00; from 2026-12-27 12:00), globals 17.15.1 (2026-12-21
  19:29; from 2026-12-28 19:29).
- pip (the lock tool cuts at midnight, so each is locked from the following midnight): PyYAML 6.0.5
  (2026-12-15 00:31; the tool takes it from 2026-12-23 00:00), tokenizers 1.0.0 (2026-12-15 16:38; and not
  before a fastembed that allows it), google-auth 2.63.7 and google-auth-oauthlib 1.6.0 (2026-12-15 19:15 and
  19:27), google-genai 3.10.0 (2026-12-15 20:30) - all four from 2026-12-23 00:00; flask-socketio 5.7.3
  (2026-12-16 00:06), openai 3.71.0 and 3.72.0, anthropic 2.22.0, google-genai 3.11.1, boto3 1.45.2 (all
  2026-12-16) from 2026-12-24 00:00; huggingface-hub 2.8.0 (2026-12-17 11:32) from 2026-12-25 00:00.
- Go: golang.org/x/crypto 0.62.0 (2026-12-15 17:53; from 2026-12-22 17:53).
- CI tools (.github/tools.env): syft 1.58.0 (2026-12-16 19:39; from 2026-12-23 19:39), osv-scanner 2.8.0
  (2026-12-17 03:46; from 2026-12-24 03:46), grype 0.124.0 (2026-12-17 13:51; from 2026-12-24 13:51), cosign
  3.1.7 (2026-12-17 18:32; from 2026-12-24 18:32).

**Tests.** tests/run-all.sh was **not** run (the brief). Each test below ran alone in the worktree under Node.js
26.15.1 with `CSC_IDENTITY_AUTO_DISCOVERY=false`, a copy-on-write clone of node_modules and of the desktop venv
with the installs above run in them (Python 3.14.7, `pip check` clean with six, httpx and httpcore
uninstalled); the number is its PASS lines.

- `npm run lint`: clean (`--max-warnings 0`). `npm run build`: passes.
- Guards on the final tree: lint-clean (6), bundle-code-splitting (35), npm-audit-clean (72), urgent-dep-update
  (49), privacy-scan (32), icon-scale (9), scripts (48), app-version-consistency (20), signal-quit (22),
  github_workflows (170), requirements_lock_consistency (1), cooldown_exceptions (16), vex (66),
  verify_pypi_release (34), pillow_imagemath_unused (10), bundled_python_version (9), about-credits-licences
  (43), electron-package-files (4). `npm audit signatures`: 878 verified.
  `scripts/licences-python.py --mode venv --lock backend/requirements.lock --strict`: exit 0 after each of the
  three Python groups.
- @eslint/js and globals: the 119 tests that read or bundle one of the 39 changed source files (6,425 PASS
  lines together), every one exit 0 - preview-rendering-indicator on its second run (a paint-timing check, 17
  of 18 while the machine was loaded, 18 alone). Not run: sos-security-network-frame and
  sos-tracked-issues-frame, which match by file name only.
- concurrently and wait-on: both launcher lines run with `electron --version` in place of the app (Vite up,
  wait-on answers, Electron 45.8.2 reached, `-k` stops the dev server, exit code 1 as with 8.2.2). The app
  itself was not started through them: it would open on the real profile.
- cryptography: mustgather_cert_key_types (11, new), accounts_sso (129), accounts_sso_optin (33), sso-ui (33),
  accounts_auth (49), accounts_isolation (29), accounts_admin_hardening (57), accounts_recovery (32),
  accounts_host_cli (31), accounts_legacy_migration (14), accounts_db_locked (10), google_calendar_auth (19),
  gcal_token_permissions (11), ssh_interactive_accounts_auth (7), ssh_interactive_session_binding (16),
  sos_security_tls (53), the nineteen mustgather_*.test.py (all exit 0), mustgather-secret-frame (101).
  **Not run: tests/sso-keycloak-live.test.mjs** - it needs an image built from this tree, and no image was
  built; the 4.15.1 image holds cryptography 50.0.2.
- asn1js and pkijs: csr-generator (23), csr-parse-back (85, new), csr-generator-live (6, new: the production
  build in Chrome), and the tests that share the changed jsdom helper (below).
- python-dateutil and fastembed: rag_relevance_filtering (39), rag_doc_id_validation (54), rag_index_consistency
  (20), rag_followup_history (19), rag_followup_query_pollution (14), rag_anaphoric_followup_wrong_case (18),
  rag-reindex-before-turn (8), ai_sdk_wire (53), ai_chat_gemini (20), ai_chat_tokens (17), ai_chat_timeout (12),
  ai_models_defaults (8), anthropic_sdk_params (33), client_error_messages (53), ssh_ai_chat_injection (8),
  browser_backend_routes (71), flask_compress_responses (24), profile_home_backend (9), server_files (153, on
  its second run: one session-status race on the first, while other tests ran).
- @lydell/node-pty: terminal-native-module (24), terminal-manager (34; one of four runs failed "an idle shell is
  not busy", a timing check), run-terminal-electron (52), run-login-env-terminal (9),
  workflow-ssh-terminal-text (16). Not run: terminal-packaged-app (no packaged build), server-terminal-io-live
  (no image of this tree).
- marked, and the jsdom helper: the 30 tests that use tests/helpers/jsdom-documents-env.mjs and the markdown,
  preview, callout, export and import tests - 45 files, all exit 0 - with documents-mermaid-live (109) and
  editor-codemirror-live (27) in Chrome, markdownify_output (17).
- **One failure, not of this round**: markdown-doc-links, 45 of 46 - "useImportExport builds the resolver from
  the documents metadata and hands it to the exporter" looks for `exportDocumentToPDFNative(freshDoc, ...` and
  src/hooks/useImportExport.js at fbb23d10 says `exportDocumentToPDFNative(printable, ...`; the test exits 0
  with it. Left as it is.
- **Not run, not verified**: the image build and everything that needs an image of this tree; a packaged
  desktop build and the frozen backend (PyInstaller with huggingface-hub 2 and loguru 0.8); OSV-Scanner itself;
  a real Raspberry Pi; a call to a real provider with a real key.

## 2026-12-23 - sqlite-libs 3.34.1-13.el9_9 through the lane under the maintainer's explicit exception to the two-day floor (RHSA-2026:120656); the 4.16.0 gate failed on it

The 4.16.0 release's gate (build.yml, Grype 0.122.1 with the VEX, `--fail-on high`) failed on the image:
**sqlite-libs 3.34.1-12.el9_9**, fixed in 0:3.34.1-13.el9_9 - CVE-2026-154740 and CVE-2026-154739 High,
CVE-2026-154742 and CVE-2026-154741 Medium. v4.16.0 is tagged and was never published; the fix goes out as
4.16.1.

**The four** are in SQLite's FTS5 full-text search (Red Hat's security data; SQLite through 3.55.0):
CVE-2026-154739 (Important, 7.8) a heap buffer overflow in `fts5ExprNearIsMatch()` for a NEAR query on an FTS5
table with pgsz=65536; CVE-2026-154740 (Important, 7.8) a heap buffer overflow in `fts5MergePrefixLists()` for a
prefix MATCH on a crafted FTS5 index, a crafted database file included; CVE-2026-154741 (Moderate, 4.4) a
use-after-free in `fts5ApiCallback()` for a crafted database; CVE-2026-154742 (Moderate, 4.4) a heap over-read
in `fts5FlushOneHash()` with secure-delete on. Each needs someone who runs SQL of their own or has a crafted
database opened and queried. Jacarium's backend opens only the databases it writes itself (backend/accounts.py,
backend/sync_store.py, the in-memory index of backend/parsers/sosreport/open_files.py), uses no FTS5 table and
gives no one an SQL prompt; a program a user runs in the Run console can load the library through Python's
`sqlite3` as that user. No `not_affected` statement is made: the fixed build is served, and taking it is the
smaller claim.

**The exception.** The maintainer's explicit exception to the lane's two-day floor, 2026-12-23, for sqlite-libs
3.34.1-13.el9_9 alone (RHSA-2026:120656, Important), so that the release the gate blocked can go out. The
erratum was released 2026-12-21 18:25:29 UTC and was 1.0 days old at the change (two days on 2026-12-23
18:25:29 UTC).

**The checks** (`scripts/verify-rpm-update.sh --cve CVE-2026-154740 --cve CVE-2026-154739 --cve CVE-2026-154742
--cve CVE-2026-154741 sqlite-libs-3.34.1-13.el9_9`, 2026-12-22 18:20 UTC):

    == CVE-2026-154740: public 2026-12-17T01:25:06Z severity Important
       Red Hat Enterprise Linux 9: RHSA-2026:120656 2026-12-21T00:00:00Z sqlite-0:3.34.1-13.el9_9
    == CVE-2026-154739: public 2026-12-17T01:25:07Z severity Important
       Red Hat Enterprise Linux 9: RHSA-2026:120656 2026-12-21T00:00:00Z sqlite-0:3.34.1-13.el9_9
    == CVE-2026-154742: public 2026-12-17T01:25:03Z severity Moderate
       Red Hat Enterprise Linux 9: RHSA-2026:120656 2026-12-21T00:00:00Z sqlite-0:3.34.1-13.el9_9
    == CVE-2026-154741: public 2026-12-17T01:25:05Z severity Moderate
       Red Hat Enterprise Linux 9: RHSA-2026:120656 2026-12-21T00:00:00Z sqlite-0:3.34.1-13.el9_9
    == RHSA-2026:120656: Red Hat Security Advisory: sqlite security update
       released 2026-12-21T18:25:29+00:00 severity Important cves CVE-2026-154739,CVE-2026-154740,CVE-2026-154741,CVE-2026-154742
       age 1.0 days
       fixed: sqlite-libs-3.34.1-13.el9_9: aarch64, i686, ppc64le, s390x, x86_64
    == registry.access.redhat.com/ubi9-minimal:9.9-1797496055@sha256:47b58c9be571650bbf7007cd1a8249889cf72c0bfc2b01e62256284911d9d986: microdnf upgrade sqlite-libs
       sqlite-libs-3.34.1-13.el9_9.aarch64: signature RSA/SHA256, Mon Dec 21 12:42:25 2026, Key ID 199e2f91fd431d51
       vendor Red Hat, Inc., built Fri Dec 18 17:32:11 2026, source sqlite-3.34.1-13.el9_9.src.rpm

    RED FLAG: RHSA-2026:120656 is 1.0 days old, younger than the lane's 2 days (under that only on the maintainer's explicit decision)

One red flag, the age - what the exception is for. Everything else holds: the build is in the erratum's fixed
list for x86_64 and aarch64; `microdnf upgrade` in the pinned base (9.9-1797496055) installs exactly
3.34.1-13.el9_9; it is signed RSA/SHA256 by Red Hat's release key (199e2f91fd431d51), vendor Red Hat, Inc.

**The lane, not the base.** ubi9-minimal 9.9-1797914194 (created 2026-12-22 04:39:35 UTC, 0.6 days old at the
change) carries 3.34.1-13.el9_9, with glibc, libxml2, gnupg2 and openssl-libs at the builds of the current
base. It is younger than the erratum and its checks (the signature, the full RPM difference) were not run; the
lane changes one package whose RPM is verified above and leaves the base as the full suite ran on it. That base,
once past its floor, empties the list again.

**The change.** deploy/Containerfile: `SECURITY_LANE_EVRS="sqlite-libs-3.34.1-13.el9_9"` - microdnf upgrades to
exactly that build and `rpm -q` asserts it; the exception is in the comment above the line.
`sqlite-libs-3.34.1-12.el9_9` (RHSA-2026:104830) leaves `LANE_BASE_EVRS`: that list is asserted after the
upgrade, and the package cannot be at both builds; it returns there at the new build with the base that carries
it. `UTIL_LINUX_MIN` is unchanged. tests/container_reproducible.test.py: the label names the build (the check
itself already accepted a list). vex/decisions.yaml is unchanged: the `fixed` statements for RHSA-2026:104830
name the -12 build of the releases that carried it, and these four need no statement in an image that has the
fix. The assertion that the `sqlite` RPM and the sqlite3 shell are absent stands (CVE-2026-119586).

**Built and scanned.** linux/arm64, as build.yml builds it (`podman build --platform linux/arm64 --format docker
--timestamp <the commit's>`), tagged `localhost/jacarium:4.16.1-arm64`: the upgrade step replaces
sqlite-libs 3.34.1-12.el9_9 with 3.34.1-13.el9_9 and nothing else, both asserts pass, `rpm -q sqlite` answers
"not installed". Grype 0.122.1 (fetched by .github/scripts/fetch-tool.sh: the recorded sha256, Anchore's signed
checksums), the database built 2026-12-22 06:20:55 UTC, on the docker-archive of that image with a 4.16.1 VEX
generated from vex/decisions.yaml and `--ignore-states not-fixed,wont-fix`, the gate's three commands: "No
vulnerabilities found", `--fail-on high` exits 0; without the VEX, `--only-fixed` finds nothing either - no
second fixable finding behind sqlite. 295 matches are ignored: 294 without a fix in the distribution (five of
them sqlite-libs, not-fixed) and one by the VEX. linux/amd64 (`localhost/jacarium:4.16.1-amd64`, built the same
way under emulation): the same one-package upgrade (sqlite-libs-3.34.1-13.el9_9.x86_64), the same three commands,
"No vulnerabilities found", the gate exits 0, nothing fixable without the VEX, 295 ignored.

## 2026-12-23 - Dependabot #86 through the ordinary lane (highlight.js 11.13.0, lucide-react 1.92.0, vite 8.4.4 with rolldown 1.5.0); #85, the base image, is held: the build is four hours old

Checked 2026-12-22 22:45 UTC. Nothing through the security lane.

**npm, one commit.** Three pins raised in package.json, then `npm install` under `min-release-age=7`. 21
entries of the root lock move, none leaves, none is new: the three packages, rolldown 1.4.0 -> 1.5.0 (vite
8.4.4 asks for `~1.5.0`; 1.5.1 of 2026-12-16 12:51 is 6.4 days old and was not taken), its sixteen
`@rolldown/binding-*` packages and `@oxc-project/types` 0.161.0 -> 0.162.0 (2026-12-07). Each was looked up in
the registry: none younger than seven days, the lock's integrity is the registry's, the same publisher as the
version it replaces (trusted publishing from GitHub Actions) with SLSA provenance as before, no install script,
no new dependency. `npm ls --all` is clean, `npm audit signatures` passes (855 packages with verified registry
signatures, 209 with verified attestations), tests/npm-audit-clean.test.mjs passes.

| Package | From | To | Published (UTC) | Age at the check | Lane |
|---|---|---|---|---|---|
| highlight.js | 11.12.0 | 11.13.0 | 2026-12-15 04:12 | 7.8 days | ordinary |
| lucide-react | 1.91.0 | 1.92.0 | 2026-12-15 06:13 | 7.7 days | ordinary |
| vite (dev) | 8.4.3 | 8.4.4 | 2026-12-15 11:32 | 7.5 days | ordinary |
| rolldown (with vite) | 1.4.0 | 1.5.0 | 2026-12-10 11:24 | 12.5 days | ordinary |

- **highlight.js 11.13.0** (the installed package compared with 11.12.0 file by file). The app loads the core
  and five grammars (src/utils/codeHighlight.js: python, go, bash, yaml, json). The class names are the same
  scheme (`hljs-` and the scope); `highlight(code, { language, ignoreIllegals })` and `.value` are unchanged.
  The core replaces the mode chain with an explicit stack and inlines `deepFreeze`; `_top`, which changes
  shape, is not read here. The release fixes regular expressions that backtrack (issues #4529 and #4582):
  of the five, bash (three rules no longer scan across blank lines) and yaml (an implicit key is bounded at
  1024 characters; a long line without a key was rescanned from every word). What a reader sees differently:
  **bash** colours command-line options (`-la`, `--color`) as `hljs-attr`, the colour of a YAML key, and keeps
  doctags in comments; **go** highlights the name of a method
  with a receiver and knows `min`, `max`, `clear`, `any` and `comparable`; **python** reads nested
  replacement fields and format specs in f-strings and an indented `>>>` prompt; **yaml** marks anchors and
  aliases only where a node can start and lets a block scalar begin with blank lines; **json** is byte for
  byte the same file. No theme rule had to change: every class these grammars now give was styled already.
- **lucide-react 1.92.0**: thirteen icons added, none removed or renamed (7520 exports before, 7559 after,
  every earlier name still there). All 288 names the app imports exist; `lucide-react/icons/play` and
  `/square` (src/utils/runBlockButton.js) are unchanged files; `Icon.mjs` differs in its licence line only.
- **vite 8.4.4**: fixes for the dev server and bundled dev (imported assets watched, source maps for the glob
  plugin, `server.sourcemapIgnoreList`), error positions for worker options. **rolldown 1.5.0** is a minor:
  faster builds, `output.codeSplitting.inlineChunks` no longer experimental, source phase imports; the two
  names it deprecates (`experimentalInlineCommonChunks`, `isolatedDeclarationPlugin`) are not used in
  vite.config.js. `npm run build` passes without a deprecation notice; `npm run lint` is clean.

**The base image stays at 9.9-1797496055 (#85).** The tag the pull request names, `9.9-1797957565`, does not
exist: the registry answers 404 for it. Red Hat's catalogue lists that build as **`9.9-1797957508`** (the
floating tag of the same images is `1797957565`; the pinned base's pair is 9.9-1797496055 / 1797496119),
manifest list `sha256:ef035740c07083958046691de352cf88de710866187d28116e9616afb55e8215`, which the registry
serves for both names. Pushed 2026-12-22 18:34:34 to 18:35:01 UTC (per architecture), about four hours old at
the check: **seven days on 2026-12-29 18:35 UTC** (two days, the security lane's floor, on 2026-12-24 18:35
UTC - only for an erratum that calls for it, which was not established here). By the catalogue's package
lists (arm64 and amd64, 111 packages each) it differs from the pinned base in three packages: **sqlite-libs
3.34.1-12.el9_9 -> 3.34.1-13.el9_9** (the build `SECURITY_LANE_EVRS` raises now, RHSA-2026:120656), gnutls
3.8.10-9.el9_8 -> 3.8.10-10.el9_9 and shadow-utils 4.9-17.el9 -> 4.9-17.el9_9.1 (their errata were not looked
up). 9.9-1797914194 (pushed 2026-12-22 05:21 to 05:22 UTC; seven days on 2026-12-29 05:22 UTC) has the first
two of the three. So the sqlite-libs entry stays in `SECURITY_LANE_EVRS`; a base with 3.34.1-13.el9_9, once
past its floor, empties the list and puts the package back in `LANE_BASE_EVRS`. deploy/Containerfile is
unchanged, so nothing was built or scanned in this round; the image's signature was not checked.

**Tests** (this branch; node_modules, backend/venv and jacarium-central/node_modules as copy-on-write clones
of the main checkout's). Highlighting: documents-code-highlight (185), documents-code-highlight-live (63),
editor-code-colours, editor-code-colours-live, editor-code-colours-perf, editor-code-blocks,
editor-code-blocks-live, editor-code-block-seams-live, editor-codeblock-selection-live,
editor-codeblocks-visible-live, run-blocks-renderer, yaml-text, diagnostics-frame-bridge,
diagnostics-detail-pages, ai-chat-formatting (19), marked-sanitised-html, no-remote-assets (51). Icons:
icon-scale, icons-scale-live, diagnostics-icons, ui-consistency. Dependencies and the lock: npm-audit-clean,
audit-mitigations, urgent-dep-update, cooldown_exceptions (16), about-credits-licences, scripts,
app-version-consistency (20), whats-new-from-git (43), release-command (37),
electron-spellcheck-dictionaries, express5-servers (39), terminal-native-module, brand, github_workflows; and,
with the Containerfile as it was, container_reproducible and vex. 37 files, all pass. The full suite was not
run.

## 2026-12-25 - base image ubi9-minimal 9.9-1797957508 through the security lane at 2.4 days (shadow-utils RHSA-2026:121299, CVE-2026-150246); it carries the sqlite-libs of RHSA-2026:120656, so `SECURITY_LANE_EVRS` is empty again

The scan of the published 4.16.2 images (amd64 and arm64) reports **CVE-2026-150246, shadow-utils
2:4.9-17.el9, fixed in 2:4.9-17.el9_9.1, High**. Grype 0.122.1 with the database built 2026-12-24 06:22:58 UTC
says the same of an image on the pinned base (`--only-fixed`: that one line). An Important finding with a fix
is what the release's gate fails on. Checked 2026-12-25 03:35 to 03:45 UTC.

**The flaw** (Red Hat's security data: Important, CVSS 8.8, public 2026-12-15). The account tools of
shadow-utils (useradd, usermod and the rest) look for `--prefix` anywhere on their command line before they
parse their options, so an argument that only begins with `--prefix=` - a user's real name, say - is taken
for the directory of the account files; with a symlink race the system's password file can be overwritten.
It needs a privileged service that hands those tools a string an unprivileged user chose; AccountsService
is the one known. Nothing in the image runs these tools or such a service: the build writes its one passwd
line with printf, the image runs as uid 1001 (`USER 1001`), the runner's supervisor writes passwd files of
its own for nss_wrapper. The package comes with the base. No
`not_affected` statement is made: the fixed build is served, and taking it is the smaller claim.

**The base, not the lane.** The 2026-12-23 entry found ubi9-minimal 9.9-1797957508 (Dependabot #85) four
hours old and held it; it noted that two days would do "only for an erratum that calls for it". This is the
erratum. The base carries the fixed shadow-utils and the sqlite-libs 3.34.1-13.el9_9 that
`SECURITY_LANE_EVRS` has raised since 2026-12-23, so taking it empties the lane's list where a second lane
entry would have lengthened it - and it is the way of 2026-12-11, 2026-12-12, 2026-12-18 and 2026-12-22.
Both clocks are past the lane's two days: the erratum (2.9 days) and the image (2.4 days). No exception
was needed.

- **RHSA-2026:121299, shadow-utils 4.9-17.el9_9.1, Important, CVE-2026-150246.** Released 2026-12-22
  05:19:39 UTC, 2.9 days old. `scripts/verify-rpm-update.sh --cve CVE-2026-150246 --image <the new base>
  shadow-utils-4.9-17.el9_9.1`:

      == CVE-2026-150246: public 2026-12-15T12:00:00Z severity Important
         Red Hat Enterprise Linux 9: RHSA-2026:121299 2026-12-22T00:00:00Z shadow-utils-2:4.9-17.el9_9.1
      == RHSA-2026:121299: Red Hat Security Advisory: shadow-utils security update
         released 2026-12-22T05:19:39+00:00 severity Important cves CVE-2026-150246
         age 2.9 days
         fixed: shadow-utils-4.9-17.el9_9.1: aarch64, ppc64le, s390x, src, x86_64
      == registry.access.redhat.com/ubi9-minimal:9.9-1797957508@sha256:ef035740c07083958046691de352cf88de710866187d28116e9616afb55e8215: microdnf upgrade shadow-utils
         shadow-utils-4.9-17.el9_9.1.aarch64: signature RSA/SHA256, Mon Dec 21 13:49:07 2026, Key ID 199e2f91fd431d51
         vendor Red Hat, Inc., built Tue Dec 15 16:31:36 2026, source shadow-utils-4.9-17.el9_9.1.src.rpm

      no red flag

  **The script was wrong about this package first**: shadow-utils has the epoch 2, the erratum's fixed list
  writes `shadow-utils-2:4.9-17.el9_9.1.<arch>`, and the script looked for the name with the epoch 0 or with
  none, so it raised "not among the erratum's fixed packages". It now accepts whatever epoch the erratum
  writes in front of the exact version-release, for that package name alone (tests/verify_rpm_update.test.py,
  2 more: the build is found under its epoch and `shadow-utils-subid` is not counted as it; another build of
  the package is still a red flag).
- **sqlite-libs 3.34.1-13.el9_9** is the build of RHSA-2026:120656, verified on 2026-12-23 (above); in the
  new base it is the same RPM (signed Mon Dec 21 12:42:25 2026 on aarch64, key 199e2f91fd431d51).
- **gnutls 3.8.10-9.el9_8 -> 3.8.10-10.el9_9: no erratum.** Red Hat's security data has no advisory that
  names this build (`csaf.json?package=gnutls-3.8.10-10.el9_9` is empty) and no record of the two CVEs its
  changelog names: "Fix CVE-2026-127039 (cert auth, Low, missing zeroization)" and "Fix CVE-2026-127040 (PSK
  auth, Low, missing return)" (the entry of 2026-11-26, with nine upstream issues: ASN.1 boundary checks,
  name constraints, PKCS#11 error checks and others). Both are GnuTLS's own records (published 2026-11-18,
  rated Low by GnuTLS): a peer under memory pressure can be made to fail when a reallocation of its
  certificate list (127039) or the copy of a PSK username in RSA-PSK (127040) fails; fixed upstream in 3.8.14.
  The RPM is Red Hat's, built 2026-12-01, signed 2026-12-16 by the release key. Grype's database lists
  neither CVE for the package (its three gnutls matches on the new image are CVE-2026-67693, 88647 and
  88648, not-fixed). In the image glib2 and gnupg2 link gnutls, both there for microdnf; glib-networking is
  not installed, and Python, Node and Caddy use OpenSSL or their own TLS. It is not named in `LANE_BASE_EVRS`: no
  erratum and no lane decision stand behind it.
- **The image.** The tag `9.9-1797957508` resolves in the registry to the manifest list
  `sha256:ef035740c07083958046691de352cf88de710866187d28116e9616afb55e8215` (the bytes served hash to it;
  amd64 `sha256:1a70dbaec52a9b353a17efb8715026023ed11b3c1fa7d63b7b8f5e356d8547f2`, arm64
  `sha256:48151cb679f2dcd9caf75c46a33d523f7c304fd1243a90b87aad744b456acdda`), equal to the catalogue's;
  `9.9-1797957565`, the name in #85, is still a 404. Pushed 2026-12-22 18:34:34 to 18:35:01 UTC, 2.4 days
  old; seven days on 2026-12-29 18:35 UTC.
- **Both architecture variants, pulled by digest** (`rpm -qa` in the old and the new base): 109 packages
  in each; the lists differ in exactly three lines, the same on amd64 and arm64 - shadow-utils 2:4.9-17.el9
  -> 2:4.9-17.el9_9.1, sqlite-libs 3.34.1-12.el9_9 -> 3.34.1-13.el9_9, gnutls 3.8.10-9.el9_8 ->
  3.8.10-10.el9_9 - nothing added or removed. All 107 packages are signed by Red Hat's release key
  (199e2f91fd431d51; the two `gpg-pubkey` entries aside), vendor Red Hat, Inc.
- **The image signature was verified** as before: `skopeo copy` (1.16.1, in the podman machine, in a
  temporary directory that was removed) under a policy that rejects everything but images signed with the
  keys in the base's own /etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release (the same file as in the pinned base)
  accepts the manifest list by digest and by tag and both architecture manifests, and the same policy
  refuses an image from another registry.
- **Noted, not taken:** ubi9-minimal 9.9-1798010985 (pushed 2026-12-23 09:11 UTC, what `9.9` and `latest`
  name now) is 1.8 days old, under the lane's floor; what it changes was not looked up. It is the ordinary
  lane's from 2026-12-30 09:11 UTC, unless an erratum calls for it earlier.

**The change.** deploy/Containerfile: both `FROM` lines move to the new tag and digest;
`SECURITY_LANE_EVRS=""` - nothing is upgraded at build time again; `LANE_BASE_EVRS` gains
`sqlite-libs-3.34.1-13.el9_9` (back in the list, at the new build) and `shadow-utils-4.9-17.el9_9.1`, so a
base without exactly these fails the build by name; the comments say why. `UTIL_LINUX_MIN` is unchanged.
tests/container_reproducible.test.py: the label of the lane check names the base. No VEX decision changes:
there is none for shadow-utils or gnutls, and the `fixed` statements for RHSA-2026:104830 name the sqlite
build of the releases that carried it. This answers Dependabot #85 (applied as 9.9-1797957508 by digest).

**Built and scanned**, both architectures as build.yml builds them (`podman build --platform linux/<arch>
--format docker --timestamp <the commit's>`), tagged `localhost/jacarium:4.16.3-arm64` and `-amd64`. In
both the runtime stage's microdnf upgrades nothing, both asserts pass, `rpm -q` answers shadow-utils
4.9-17.el9_9.1, sqlite-libs 3.34.1-13.el9_9, gnutls 3.8.10-10.el9_9, openssl-libs 3.5.10-1.el9_9, util-linux
2.37.4-28.el9_9.1 and python3.14 3.14.10-1.el9_9; `rpm -q sqlite` answers "not installed"; 136 packages.
Grype 0.122.1 (fetched by .github/scripts/fetch-tool.sh: the recorded sha256, Anchore's signed checksums),
after `grype db update` (the database built 2026-12-24 06:22:58 UTC), on the docker-archive of each image
with a 4.16.3 VEX generated from vex/decisions.yaml and `--ignore-states not-fixed,wont-fix`, the gate's
three commands: "No vulnerabilities found" and `--fail-on high` exits 0, on arm64 and on amd64; without the
VEX, `--only-fixed` finds nothing either. 296 matches are ignored in each: 289 not-fixed and 6 wont-fix in
the distribution (shadow-utils' CVE-2013-4235 among the wont-fix) and one by the VEX (GO-2026-6813, go-jose
v3 in Caddy - a VEX statement is matched by the image's tag, so an image tagged otherwise shows that one
line, Unknown severity, and the gate still exits 0). The control: the 4.16.1 image of 2026-12-23, on the
old base, gives CVE-2026-150246 as its one fixable finding under the same database.

**Tests** (this branch; node_modules, backend/venv and jacarium-central/node_modules as copy-on-write clones
of the main checkout's; Node 26.15.1). On the Containerfile and its tools: container_reproducible (19), vex
(66), verify_rpm_update (22), cooldown_exceptions (16), build_platform (16), apply_vex (12),
github_workflows (170), scripts (shellcheck is not installed here, so its lint was a SKIP; the script's
change is inside its Python part). On images built from this Containerfile: container-deploy (123, its own
build), deploy-to-host (107, its own builds, the podman machine as the target), deploy-podman-machine (17),
and on `localhost/jacarium:4.16.3-arm64` server-files-container (48) and kube-play-files-run (46). All
pass. The full suite was not run: the change is the image's base and three RPMs in it.

## 2026-12-25 - the workflow tools through the ordinary lane: syft 1.58.0, grype 0.124.0, cosign 3.1.7, osv-scanner 2.8.0; scorecard, actionlint and slsa-verifier are at their newest

`.github/tools.env` only: no workflow, no script and no VEX handling changes. Release times read from the
projects' release API on 2026-12-25 09:03 UTC; every release taken is past the seven days.

| Tool | From | To | Published (UTC) | Age | Lane |
|---|---|---|---|---|---|
| syft | 1.57.2 | 1.58.0 | 2026-12-16 19:39 | 8.6 days | ordinary |
| grype | 0.122.1 | 0.124.0 | 2026-12-17 13:51 | 7.8 days | ordinary |
| cosign | 3.1.6 | 3.1.7 | 2026-12-17 18:32 | 7.6 days | ordinary |
| osv-scanner | 2.7.1 | 2.8.0 | 2026-12-17 03:46 | 8.2 days | ordinary |

**Left.** osv-scanner 2.8.1 (2026-12-22 06:14 UTC) is seven days old on 2026-12-29; its notes name a start-up
crash on Apple M5 machines among its fixes, which the Linux runners do not meet. There is no grype 0.123.
Unchanged because nothing newer exists: scorecard 5.7.0 (2026-11-19), actionlint 1.7.12 (2026-03-30),
slsa-verifier 2.7.1 (2025-06-27; the v2.7.1-rc.2 beside it in the list is older).

**Where each sha256 comes from, and what was verified** (macOS arm64; github.com release assets of
anchore, sigstore, google and slsa-framework only; the tools in a directory of this round, not
/tmp/jacarium-tools):

- **syft, grype**: the eight lines of `syft_1.58.0_checksums.txt` and `grype_0.124.0_checksums.txt`. Each
  file's `.sigstore.json` bundle verifies with the cosign pinned before (3.1.6) and with 3.1.7, for the
  identity `https://github.com/anchore/<tool>/.github/workflows/release.yaml@refs/heads/main`. The same
  values are the `digest` the release API reports for the assets. `.github/scripts/fetch-tool.sh syft` and
  `grype` under the new tools.env: the sha256, the checksums' signature, the archive against the signed
  checksums - all pass. Both releases are immutable.
- **cosign** (a trust root): the four lines of `cosign_checksums.txt`, whose bundle verifies with cosign
  3.1.6 for `keyless@projectsigstore.iam.gserviceaccount.com` (issuer accounts.google.com). All four
  binaries (linux and darwin, amd64 and arm64) were fetched: each one's sha256 is the line of the file and
  the API's digest, and each one's own `.sigstore.json` bundle verifies with 3.1.6: "Verified OK" four
  times. `fetch-tool.sh cosign` under the new tools.env passes (the sha256, then 3.1.7 verifying its own
  bundle). The release is immutable.
- **osv-scanner**: the sha256 of `osv-scanner_linux_amd64` and `osv-scanner_linux_arm64` as downloaded,
  equal to the API's digests (the release has no checksums file). slsa-verifier 2.7.1 (darwin arm64, its
  sha256 `39abfcf5...8bcb05c` in the project's SHA256SUM.md and in the release API) on the release's
  `multiple.intoto.jsonl` with `--source-uri github.com/google/osv-scanner --source-tag v2.8.0`: "PASSED:
  SLSA verification passed" for both Linux binaries and the darwin arm64 one that ran the comparison below
  (the same three of 2.7.1 pass too). fetch-tool.sh itself has no darwin pin for osv-scanner or
  slsa-verifier, so its osv-scanner branch was followed by hand, not run.

**Grype 0.122.1 and 0.124.0 on the same image, the same database** (`localhost/jacarium:4.16.3-arm64`,
saved with `podman save --format docker-archive`, nothing pulled or built; database v6.1.11 built 2026-12-25
06:20:05 UTC, one copy for both; the VEX from `scripts/vex.py --version 4.16.3`, 87 statements). 0.124.0's
notes name changes to matching - Go aliases kept in the related vulnerabilities, a disputed status, scans
that showed no match, architecture awareness, search rules per distribution - so the two were compared
match by match:

- The gate as build.yml runs it (`--vex ... --ignore-states not-fixed,wont-fix --fail-on high`): **exit 0
  with both**; the table of both is "No vulnerabilities found"; the JSON of both has 0 matches and the same
  296 ignored ones (289 not-fixed, 6 wont-fix, 1 by the VEX), with the same related ids, severities and fix
  data on every one.
- Without the VEX: the same one match in both, GO-2026-6813 in go-jose/v3 v3.0.5 (severity "Unknown"), the
  one the VEX covers.
- The weekly rescan's path (`grype sbom:... --only-fixed`, then `.github/scripts/apply-vex.py` on the JSON
  and the SARIF): 0 matches with both. With no filter at all, so that apply-vex.py has something to do:
  296 matches in both (6 High or Critical, none of them with a fix), identical by id, package, version,
  severity and related ids; apply-vex.py drops the same five from both (GO-2026-6813 and three GHSA
  entries of go-jose/v3, GHSA-rr9w-vmjp-9cg9 of pillow), 291 are left in the JSON and in the SARIF of both.
  apply-vex.py already compares a statement's id and aliases with a finding's id and its related ids, so
  more related ids can only match more; nothing in it needed a change.

**Syft 1.57.2 and 1.58.0** on that archive with build.yml's flags: 513 packages and 4272 files in both
SPDX documents, the packages equal name by name, version by version, purl and CPE by purl and CPE (so the
VEX statements still name components as Syft names them); `sbom-packages.py` writes the same 513 packages
and 1362 relationships from both.

**OSV-Scanner 2.7.1 and 2.8.0** on the three lock files with scan.yml's command and the ignore list
`scripts/vex.py --osv-config` writes (72 entries): **exit 0 with both**, "No issues found", an empty SARIF
(0 rules, 0 results) from both, the same 23 "filtered out" lines. With an empty configuration instead, to
see what the ignore list holds back: exit 1 with both, the same 23 vulnerabilities in the same 23 alias
groups, and the two SARIF files carry the same 23 results - rule id, file, level and
`primaryLocationLineHash` equal. 2.8.0's "one SARIF result per vulnerability alias group" changes nothing
for these lock files: every group here already was one result. With the committed `osv-scanner.toml`
(what Scorecard's check loads): the same one line from both, GHSA-rr9w-vmjp-9cg9 of pillow in
backend/requirements.lock, which that file does not cover by design (npm components only). Code scanning's
`osv-scanner` category is empty before and after, so no alert there is renumbered by this.

**cosign 3.1.7's flags.** What build.yml uses - `login -u --password-stdin`, `sign --yes`, `attest --yes
--type spdxjson|openvex --predicate`, `verify --certificate-identity --certificate-oidc-issuer` - and what
fetch-tool.sh uses (`verify-blob --bundle`) are all in 3.1.7's help; `spdxjson` and `openvex` are still
predicate types. `cosign verify` loses `--insecure-ignore-tlog` and `--use-signed-timestamps` for
`--rekor-threshold` and `--timestamp-threshold`; neither old flag is used anywhere in the repository. The
keyless signing itself runs only in the publish job, so the first release after this is its real test.

**Tests** (this branch; node_modules as a copy-on-write clone, the main checkout's Python environment read
only): github_workflows (170, with actionlint 1.7.12 over the workflows), vex (66), apply_vex (12),
cooldown_exceptions (16), `npm run lint`. All pass. The full suite was not run: the change is eighteen
values in one file that only the workflows read.

## 2026-12-25 - the ordinary round of 2026-12-25: playwright-core 1.66.1, lucide-react 1.94.0, eight Python pins (PyYAML 6.0.5, google-auth 2.63.7, google-auth-oauthlib 1.6.0, google-genai 3.11.1, openai 3.72.0, anthropic 2.22.0, boto3 1.45.3, Flask-SocketIO 5.7.3), golang.org/x/crypto 0.62.0 for the Caddy build; nothing through the security lane

Checked 2026-12-25 09:01 to 09:10 UTC. Every version here is past its seven days and none fixes an advisory:
this is the ordinary lane, recorded here because the rounds are.

| Package | From | To | Published (UTC) | Age at the check | Lane |
|---|---|---|---|---|---|
| playwright-core (dev) | 1.66.0 | 1.66.1 | 2026-12-17 23:46 | 7.4 days | ordinary |
| lucide-react | 1.92.0 | 1.94.0 | 2026-12-17 06:11 | 8.1 days | ordinary |
| PyYAML | 6.0.4 | 6.0.5 | 2026-12-15 00:31 | 10.4 days | ordinary |
| google-auth | 2.63.6 | 2.63.7 | 2026-12-15 19:15 | 9.6 days | ordinary |
| google-auth-oauthlib | 1.5.0 | 1.6.0 | 2026-12-15 19:27 | 9.6 days | ordinary |
| google-genai | 3.9.0 | 3.11.1 | 2026-12-16 23:33 | 8.4 days | ordinary |
| openai | 3.69.1 | 3.72.0 | 2026-12-16 22:30 | 8.4 days | ordinary |
| anthropic | 2.21.0 | 2.22.0 | 2026-12-16 16:42 | 8.7 days | ordinary |
| boto3 | 1.45.0 | 1.45.3 | 2026-12-17 20:29 | 7.5 days | ordinary |
| botocore (with boto3) | 1.45.0 | 1.45.3 | 2026-12-17 20:29 | 7.5 days | ordinary |
| Flask-SocketIO | 5.7.2 | 5.7.3 | 2026-12-16 00:06 | 9.4 days | ordinary |
| golang.org/x/crypto (Caddy build) | v0.61.0 | v0.62.0 | 2026-12-15 17:53 | 9.6 days | ordinary |

**Not taken, inside their seven days** (or behind the lock's cutoff, which is midnight: releases up to
2026-12-18 00:00 UTC): openai 3.73.0 (2026-12-18 03:38, seven days old by the hour but after the cutoff) and
later, anthropic 2.23.0 (2026-12-18 18:43) and later, google-genai 3.12.0 (2026-12-18 16:51), boto3 and botocore
1.45.4 (2026-12-18 20:30) and later, lucide-react 1.95.0 (2026-12-22) and 1.96.0 (2026-12-23).

**npm.** Two pins raised in package.json, then `npm install` under `min-release-age=7`: two entries of the
root lock move, none leaves, none is new. Both are published by trusted publishing from GitHub Actions, like
the versions they replace, with SLSA provenance and the registry's signatures; the lock's integrity is the
registry's; neither has an install script or a dependency. `npm ls --all` is clean, `npm audit signatures`
passes (855 packages with verified registry signatures, 209 with verified attestations).

- **playwright-core 1.66.1** (the installed package compared with 1.66.0 file by file): new browser builds -
  Chromium 161.0.8219.4 (revision 1260, from 160.0.8195.19 / 1259), Firefox 162.0.1 (1589, from 162.0 / 1586),
  WebKit 2413 (from 2405) - with the device descriptors' user agents and the protocol types that follow them.
  In the code: Firefox is started with Remote Settings turned off, and two environment switches for Firefox are
  gone (`PLAYWRIGHT_FIREFOX_LEGACY_DOWNLOADS`, `PLAYWRIGHT_FIREFOX_UTILITY_PRINCIPAL`); nothing here sets them.
  The browsers were installed beside the earlier ones (`npx playwright-core install chromium
  chromium-headless-shell webkit firefox`); tests/helpers/check-playwright-browsers.mjs finds all four.
- **lucide-react 1.94.0**: two icons added (`egg-crack`, `leather`), none removed or renamed; `Icon.mjs` differs
  in its licence line only.

**Python.** Eight pins raised in backend/requirements.txt, then `backend/lock-requirements.sh
--upgrade-package botocore` (boto3 1.45.3 asks for botocore >= 1.45.3). Ten lines of the lock move - the eight
and botocore, and the header's cutoff - and no other indirect pin: 111 entries as before.
`scripts/verify-pypi-release.py` was run for each of the nine against the version it replaces: the same
author on every one, the index's sha256 for the sdist and a wheel, no dependency added (boto3's botocore floor
is its own version, as always). PEP 740 provenance as before: openai from its repository's
`create-releases.yml` (environment `publish`), the three Google packages attested by Google; PyYAML,
anthropic, boto3, botocore and Flask-SocketIO carry none, and carried none before. The script's flags are
written for the security lane's diff review; each one was read:

- **PyYAML 6.0.5** changes how a mapping's merge keys are resolved (`flatten_mapping`) and caps a base-60
  integer at 1000 places (a `ConstructorError` past that). Compared on the same documents with 6.0.4, the pure
  loader and the C one: `<<` with one mapping, with a list of mappings, nested merges and an explicit key
  beside a merge give the same result. One difference: a mapping that writes `<<` twice (not valid YAML) now
  keeps the last one, as 6.0.3 and earlier did; 6.0.4 merged both.
- **anthropic 2.22.0** moves the platform clients (Vertex, Bedrock, AWS, Foundry, Google Cloud) from
  `anthropic/lib` into `anthropic/_cloud_clients`; `anthropic/lib/vertex` and the others stay as modules that
  re-export them, and the package imports them statically, so `from anthropic import AnthropicVertex`
  (backend/ai_chat.py) and the frozen backend's import analysis are as before. That move is the whole of the
  flags (the environment reads and the network use are the files at their new paths). `AnthropicVertex`
  takes `project_id` and `region` as before. From the changelog: an API key with a line break or a space
  around it is trimmed; token usage of fallbacks corrected; the beta telemetry-destination fields changed
  (not used here).
- **openai 3.70.0 to 3.72.0**: additions to the API surface (agent session events and outcomes, organization
  webhook endpoints, image results in web search, a model name); the flags are those new resource and type
  files. Nothing removed that the backend calls.
- **google-genai 3.10.0 to 3.11.1**: Interactions and Live API additions, URL path parameters validated in
  Files and downloadMedia; the flag is one more request in `file_search_stores.py` (not used here).
- **google-auth-oauthlib 1.6.0**: a `universe_domain` in the client configuration is validated (a regular
  expression - the "eval" flag) and passed to the credentials; `get_user_credentials` reads
  `GOOGLE_CLOUD_UNIVERSE_DOMAIN` (the "env" flag; backend/google_calendar.py uses `InstalledAppFlow`, not
  that function). **google-auth 2.63.7**: no flag; universe-domain handling in the credential classes
  (`with_universe_domain` validates its argument, copies keep the domain); google/oauth2 is unchanged.
- **boto3 / botocore 1.45.3**: service model updates (botocore's data files and its list of service names);
  boto3's setup.py and setup.cfg change with the botocore floor, its code in the version line only.
- **Flask-SocketIO 5.7.3**: docstrings only (the new server options of python-socketio described).

**The Caddy build.** `ARG XCRYPTO_VERSION=v0.62.0` in deploy/Containerfile. `scripts/verify-go-module.sh
golang.org/x/crypto v0.62.0 --min-age-days 7`: no red flag - sum.golang.org record 73933991, `h1:fnfBGeDTM7ALeYoo88VbAksoKfWscObCOiUvImAbwZo=`,
go.mod `h1:qywgRrkk8CUzHAezvsBJWGQjrBXHTAgebh8POubonFg=`, tagged 2026-12-15 17:53:12 UTC from
go.googlesource.com/crypto at e3d827ec689428c63f8691979ac3058a4b1a4cb9. Three commits since v0.61.0: the
ssh package puts the X25519 and P-256 key exchanges later in its default order, ssh/agent documents its
threat model, and the go.mod names x/net v0.65.0. Its x/sys, x/term and x/text requirements are those of
v0.61.0 (0.51.0, 0.49.0, 0.45.0), so no other module of the build moves. No advisory against v0.61.0 or
v0.62.0 (OSV). The build asserts the version from `caddy build-info`, and that no openpgp package is linked,
as before.

**Tests** (this branch; node_modules and backend/venv as copy-on-write clones of the main checkout's, the
venv then installed from the new lock: `pip check` is clean and requirements_lock_consistency finds the venv
equal to the lock). `npm run lint` is clean, `npm run build` passes. The lock and the pins:
requirements_lock_consistency, cooldown_exceptions (16), verify_pypi_release, npm-audit-clean (72),
audit-mitigations, urgent-dep-update, about-credits-licences, scripts (shellcheck is not installed here: its
lint was a SKIP), app-version-consistency, whats-new-from-git, release-command, github_workflows,
bundled_python_version (no frozen backend here: SKIP), run-all-preflight, run-all-node-preflight,
no-remote-assets, bundle-code-splitting. The providers and the sockets: ai_sdk_wire (53),
anthropic_sdk_params, ai_chat_gemini, ai_chat_timeout, ai_chat_tokens, ai_models_defaults,
ssh_ai_chat_injection, client_error_messages, socket_origin (21), ssh_interactive_accounts_auth,
ssh_interactive_session_binding, google_calendar_auth, google-calendar-optional, settings_reserved_keys,
settings_scope_backend, browser_backend_routes, accounts_isolation, server_files, copr_assets,
ai-stream-timeouts, ai-chat-second-question-stream, ai-chat-delete-conversation, ai-context-content,
quick-ai-default-provider. YAML: yaml-text (55), the eight mustgather_* files that read YAML,
diagnostics_components, diagnostics_findings_mustgather. Icons: icon-scale, icons-scale-live (26),
diagnostics-icons (135), ui-consistency, button-primary-consistency, editor-toolbar, run-blocks-renderer,
accounts-ui, browser-mode, calendar-sync-menu, notifications-clear-all, task-done-checkbox,
markdown-callouts, tab-side-preview, panels-open-right, link-colour. The new browsers, live:
editor-spell-menu-browser-live, rename-no-drag-live, documents-file-links-live,
preview-html-document-live, context-submenu-stays-live, editor-section-line-live - Chromium 161.0.8219.4
and WebKit 2413 start and pass. The Caddy build: vex (66), container_reproducible (19), apply_vex, and
container-deploy (124), which builds deploy/Containerfile - the build's own check of `caddy build-info`
against `XCRYPTO_VERSION` passed with v0.62.0, and the image installs the new lock. 78 files pass.

Three things did not pass, none of them from this round's versions:

- **Firefox did not start in the session that ran these tests**: "Could not find profile folder", with the
  new build (1589, playwright-core 1.66.1) and equally with the previous one (1586, playwright-core 1.66.0),
  also when started by hand with an existing profile folder. So editor-spell-menu-browser-live skipped its
  Firefox part, and the new Firefox build is installed but not shown to start. The full suite on the
  maintainer's session has to show it.
- **verify_go_module: 13 of 14.** The check "a version the checksum database does not know is a red flag"
  fails here because this session's `/usr/bin/curl` (8.14.1) exits 0 after a failed request when `--retry` is
  given (`curl -f --retry 2` on a 404 prints error 22 and returns 0; without `--retry` it returns 22).
  scripts/verify-go-module.sh still stops on such a version (no module hash in the record is a red flag, and
  the empty proxy record ends the script), but not with the message the test expects. The script and the
  test are unchanged in this round.
- **diagnostics-ui-consistency** was cut by the 25-minute limit this run gave each file, after 3685 checks
  with no failure.

The full suite was not run.
