<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/brand/mark.svg">
  <img src="public/brand/mark-light.svg" alt="" width="72" height="72" align="left" hspace="12">
</picture>

# Jacarium

Everything you know and use for technical work, in one place.

[jacarium.com](https://jacarium.com) · [AGPL-3.0 licence](LICENSE) · [Support Jacarium](#support-jacarium) · [Changelog](CHANGELOG.md)

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jacarium/jacarium/badge)](https://scorecard.dev/viewer/?uri=github.com/jacarium/jacarium)
[![CodeQL](https://github.com/jacarium/jacarium/actions/workflows/codeql.yml/badge.svg)](https://github.com/jacarium/jacarium/actions/workflows/codeql.yml)
[![Release build](https://github.com/jacarium/jacarium/actions/workflows/release.yml/badge.svg)](https://github.com/jacarium/jacarium/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/jacarium/jacarium)](https://github.com/jacarium/jacarium/releases/latest)
[![COPR build](https://copr.fedorainfracloud.org/coprs/robincernin/jacarium/package/jacarium/status_image/last_build.png)](https://copr.fedorainfracloud.org/coprs/robincernin/jacarium/)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/15975/badge)](https://www.bestpractices.dev/projects/15975)
[![SLSA Build Level 3](https://slsa.dev/images/gh-badge-level3.svg)](#security--supply-chain)

<br clear="all">

> **Built by an engineer, for engineers who troubleshoot.**
>
> I created Jacarium to make troubleshooting faster. It's very opinionated,
> because it was built around my own requirements, and I'm sharing it because
> it works very well for me.
>
> — [Robin Cernin](https://github.com/zerodayz)

| | |
|---|---|
| ![Documents view with a Kubernetes upgrade runbook open](docs/screenshots/01-documents.webp) | ![Split view: a runbook's Markdown source on the left, a rendered architecture document with a diagram on the right](docs/screenshots/02-documents-split.webp) |

## Security & supply chain

As an engineer, DevSecOps Certified AI Security Professional and Certified
Software Supply Chain Security Expert, I make security the priority in this
app: what you download can be traced back to
the exact source and the exact build that produced it, and you can check it
yourself.

- **SLSA Build L3 provenance** for every installer, the container image and
  the SBOMs: built by the reusable workflow
  [`.github/workflows/build.yml`](.github/workflows/build.yml) on
  GitHub-hosted runners, signed in a job that runs no project code (GitHub
  artifact attestations, Sigstore), and verified by the release job before
  the draft release exists.
- **SBOMs** (SPDX and CycloneDX JSON) per installer platform and per image
  architecture, attached to every release and attested (for the image, the
  attested document is the package-level copy `...packages.spdx.json`: the
  full SPDX with every file is attached too but is over the 16 MiB
  attestation limit).
- **Signed images**: `quay.io/zerodayz/jacarium` is signed with cosign,
  keyless, the SBOM attached as a cosign attestation.
- **Signed source**: the release commit and tag are SSH-signed; the public
  keys are in [`.github/allowed_signers`](.github/allowed_signers).
- **Dependency policy**: in general nothing younger than 7 days is
  installed (npm `min-release-age`, the Python lock, pip, Dependabot's
  cooldown); a fix for a published advisory may go in from 2 days of age,
  per package, after its publisher, signature, provenance and code diff
  have been checked by the scripts in `scripts/` and logged in
  [`docs/security/urgent-updates.md`](docs/security/urgent-updates.md) -
  younger than that only on the maintainer's explicit decision. Base
  images are pinned by digest, GitHub actions by full commit - only
  GitHub's own actions (`actions/*`, `github/codeql-action`) plus one
  explicit exception, `ossf/scorecard-action`, which alone can publish the
  Scorecard results behind the badge above. Third-party tools run as pinned
  binaries verified against [`.github/tools.env`](.github/tools.env) and
  their upstream signatures.
- **Continuous checks**: CodeQL over the JavaScript and Python sources and
  the OpenSSF Scorecard weekly and on every push (the badges above);
  OSV-Scanner over the lock files on every push, Grype over the image at
  build time (a High or Critical finding with a fix fails the build unless
  the VEX says it does not apply) and weekly over the SBOMs of the latest
  release, so a CVE published after a release is flagged without a rebuild;
  the published source scanned for personal data and secrets before every
  release.
- **VEX**: every release ships an [OpenVEX](https://openvex.dev) statement,
  `jacarium-X.Y.Z.openvex.json`, generated from the reviewed decisions in
  [`vex/decisions.yaml`](vex/decisions.yaml): which scanner findings do not
  affect Jacarium and why (verified in the code, never assumed), and which
  have a fix pending.
- **Reproducible image build**: the same commit builds to the same layers
  except one (the rpm database's install times), checked weekly in CI;
  what was measured and what remains is in
  [`docs/security/reproducible-builds.md`](docs/security/reproducible-builds.md).

**Verify this release** - with the [GitHub CLI](https://cli.github.com/)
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
# the container image: provenance, then the cosign signature and the SBOM attestation
gh attestation verify oci://quay.io/zerodayz/jacarium:X.Y.Z --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --deny-self-hosted-runners
cosign verify quay.io/zerodayz/jacarium:X.Y.Z \
  --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation --type spdxjson quay.io/zerodayz/jacarium:X.Y.Z-amd64 \
  --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
# the VEX statement of the release (which scanner findings do not affect Jacarium, and why): attached to the
# release as jacarium-X.Y.Z.openvex.json, attested on every installer, and attached to the image
gh attestation verify <file> --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --predicate-type https://openvex.dev/ns/v0.2.0
cosign verify-attestation --type openvex quay.io/zerodayz/jacarium:X.Y.Z \
  --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
# offline: every file's attestations are attached beside it as <file>.intoto.jsonl (one Sigstore bundle per
# line: the provenance, and for an installer the SBOM and VEX attestations too); --bundle reads them from
# disk instead of GitHub's store, --predicate-type picks the SBOM or VEX one as above. On a machine without
# any network, fetch the Sigstore trust root first (gh attestation trusted-root > trusted_root.jsonl, on a
# connected one) and add --custom-trusted-root trusted_root.jsonl
gh attestation verify <file> --bundle <file>.intoto.jsonl --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --deny-self-hosted-runners
# the source: the signed release tag and commit, in a clone of the repository
git -c gpg.ssh.allowedSignersFile=.github/allowed_signers verify-tag vX.Y.Z
git -c gpg.ssh.allowedSignersFile=.github/allowed_signers verify-commit vX.Y.Z^{commit}
```

Found a security issue? Please report it privately, as described in
[SECURITY.md](SECURITY.md).

## What it does

Jacarium keeps your notes, cases and tools for technical work in one place,
and works offline by default.

- **Documents**: Markdown notes and runbooks with real-time collaboration,
  templates, diagrams, GitHub-style callouts (`> [!NOTE]`, `> [!WARNING]`),
  links between documents that survive renames (`[[doc:...]]`, picked by
  title) and export to Markdown, ZIP, JSON or PDF (PDF in the desktop app).
  A document can be previewed beside its editor (right-click its tab >
  Preview in Right Pane), and very large documents, up to about two million
  lines, stay usable.
- **Files** (desktop app): a folder on your disk as a second library beside
  Documents, with an IDE-style tree, text files in a code mode, viewers for
  images, PDFs and audio, and Find in Files across both libraries. See
  [Files and running code](#files-and-running-code-desktop-app).
- **Run** (desktop app): run a code file, or a fenced code block of a
  Markdown document, and read the output under the editor; an integrated
  terminal sits in the same panel.
- **Diagnostics**: open an sosreport and read processes, CPU and memory as
  charts, with a Log Viewer for the journal and the pod logs under
  `var/log/pods`; plus Kubernetes diagnostics for a must-gather, with
  Config Map and Secret pages under Workloads (a config map's
  credential-like values and every secret's values are masked until you
  press Reveal; must-gather usually does not collect a secret's values, and
  the page says so).
- **Tasks**: Taskwarrior tasks with projects, priorities, due dates and
  saved filters.
- **Kanban**: boards for roadmaps and day-to-day work.
- **Workflows**: a visual workflow builder: REST calls, SSH, conditions,
  loops and transformations, wired together on a canvas.
- **Robin**: an AI chat for debugging, with your own model provider; with
  a local model (Ollama) it can also answer from your own notes.
- **And more**: Jira search, calendars, quizzes and tools; a theme editor
  that sits beside the app and shows every change live.
- **One status bar**: along the bottom of every page, with the page's own
  items (in Documents the line and column, the language and the encoding)
  and the home-server connection at its right end (a phone has no bar: the
  connection icon sits above the bottom bar).
- **On a phone**: open a self-hosted Jacarium in your phone's browser and
  it switches to a layout made for phones, with a bottom bar, drawers for
  the sidebars and a menu button on every list item. Workflows are view-only
  on a phone; edit them on the desktop.

| | |
|---|---|
| ![Workflow builder with a health check, a condition and a webhook](docs/screenshots/06-workflow-builder.webp) | ![Taskwarrior tasks with projects, priorities and due dates](docs/screenshots/05-tasks.webp) |
| ![Kanban board for a Q4 platform roadmap](docs/screenshots/04-kanban.webp) | ![Robin AI chat debugging a stuck Kubernetes rollout](docs/screenshots/07-robin-chat.webp) |

On a phone:

| | | | |
|---|---|---|---|
| <img src="docs/screenshots/phone-documents.webp" alt="A Kubernetes upgrade runbook open on a phone" width="200"> | <img src="docs/screenshots/phone-tasks.webp" alt="Taskwarrior tasks on a phone, one active with a running timer" width="200"> | <img src="docs/screenshots/phone-kanban.webp" alt="Kanban board on a phone, one column per screen" width="200"> | <img src="docs/screenshots/phone-workflow.webp" alt="A health-check workflow in the phone's view-only reader" width="200"> |

## Files and running code (desktop app)

The desktop app can show a folder of your disk next to your documents, and
run the code in it. A browser has neither by itself: there Files is
disabled in the menu and there is no Run button and no terminal - unless
the self-hosted server it is signed in to provides them (below). The phone
layout never has them.

- **Files**: the section's menu > View > Files, then pick a folder. The tree
  is the folder tree, at any depth and with no limit on the number of files:
  New File, New Folder, Rename, Move to Folder, Duplicate, Delete (to the
  system trash), multi-select with Cmd/Ctrl-click and Shift-click, drag and
  drop. Tabs of files and documents sit side by side.
- **Not synced, not merged**: Documents live in the local database, Files
  live in your folder, and nothing is copied between them. Home-server sync,
  sharing and live collaboration belong to Documents; to sync a folder, use
  the tool you already use on it (Git, Syncthing, iCloud ...).
- **Links to files**: `[[file:Runbooks/Incident triage.md]]` links to a file
  by its path from the Files folder (`/file`, typing `[[file:`, or Insert >
  Link to file opens a search by name); `[[file:path|text]]` sets the text.
  It works in a document and in a Markdown file alike, and so does a link
  to a document (`[[doc:...]]`, `/link`). Clicking one in the preview opens
  the file in Files. A file has no permanent id: after a rename or a move
  the link shows **File not found** until it is picked again. Where Files
  is not available the link shows the file's name and says so.
- **Code mode**: any text file that is not Markdown opens with syntax
  highlighting for its language - 143 languages, listed in
  [docs/FILES_LANGUAGES.md](docs/FILES_LANGUAGES.md) - and local code
  completion (no language server). Saving never reformats: encoding, line
  endings and the final newline stay as they were.
- **Viewers**: images (zoom, fit, rotate), PDFs (pages, zoom, find, text
  selection; a PDF's scripts never run and its links are not clickable) and
  audio. They are read-only.
- **Auto save** for files: After delay (the default), On focus change, On
  window change or Off; a file that changed shows an **M** on its row and
  its tab.
- **Find in Files** searches Everywhere, or one group: Documents (all, or a
  category) or Files (all, or a top-level folder). In Files it reads every
  text file.
- **Run panel**: Run on a code file's toolbar starts it with an interpreter
  found on this device (Python, Node.js, Deno, Bun, shell, Ruby, Perl, PHP,
  Go, or one you add in Settings > Interpreters) and shows the output under
  the editor: stderr in the error colour, an input line for stdin, Stop, the
  exit code and the time it took. The interpreter is in the status bar,
  after the language; click it to choose another.
- **Terminal**: the panel's second tab is your login shell on a real
  terminal, started in the Files folder; several terminals can be open.
- **Run a code block**: a fenced block of a Markdown document or file whose
  language an interpreter here runs (`bash`, `python`, `js` ...) gets a Run
  button, in the editor and in the preview. The first run of a document's
  code asks first, showing the block, the interpreter and the folder; a
  document shared with you, or last edited by someone else, asks every time.
- **Zen mode** keeps the status bar and the Run panel.

Running code means what it means in a terminal: the program runs **with
your rights**, and Jacarium does not sandbox it. Nothing runs by itself -
only when you press Run, its shortcut or its menu item - and the first run
or terminal in a folder asks whether code from it may run. The details are
in [docs/DESKTOP.md](docs/DESKTOP.md#files-the-files-of-a-folder) (Files)
and [docs/DESKTOP.md](docs/DESKTOP.md#running-code-the-run-panel) (the Run
panel, code blocks, and what running code means).

**On a self-hosted server** (off by default): an administrator can turn
Files, the Run panel and the terminals on for every signed-in user of the
instance. The UI is the same; what differs is where things are. Each user
gets a folder of their own on the server instead of choosing one, and
programs run in a separate *runner* container - with that user's rights
there, not in the app container and not on your computer. That is remote
code execution for everyone with an account, by design, and not a sandbox:
a program reaches the user's own folder and the runner's network, and not
other users' folders or the app's data. The interpreters are the runner's
(bash, sh, Python, Node.js); the Run panel shows whether your session in
the runner is running; click that state for Start, Terminate or Restart. If the runner is not
there, nothing runs anywhere else. Setting it up, and what exactly users
can reach: [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#files-and-running-code).

| | |
|---|---|
| ![The Files section with a folder tree under Documents, a Python file open in the code mode, and the Run panel's Output tab showing what the file printed](docs/screenshots/files-code-run.webp) | ![The Run panel's Terminal tab: a shell in the Files folder with a few commands and their output](docs/screenshots/files-terminal.webp) |
| ![A Markdown document in Preview with a Run button on its bash code block, and the block's output in the Run panel](docs/screenshots/run-code-block.webp) | ![A PDF from the Files folder in the PDF viewer, with the page and zoom in the status bar](docs/screenshots/files-pdf.webp) |

![Find in Files with the scope Everywhere: matches from documents and from files of the folder, with a preview of the selected match](docs/screenshots/find-in-files.webp)

These screenshots are reproducible with a synthetic folder:
`npm run screenshots:files`.

## Accessibility

Settings > Accessibility holds the reading aids. A ready-made profile sets
them all at once, and every option can still be changed on its own:

- **Profiles**: Comfortable reading, Dyslexia friendly, Low vision, Focus,
  Red-weak, Green-weak, Blue-weak and Calm; Default puts everything back.
- **Text**: text size from 90 % to 200 % for all reading text, with "Scale
  the interface too" for the controls; the reading fonts Atkinson
  Hyperlegible, Lexend and OpenDyslexic, and Atkinson Hyperlegible Mono
  for code; line height, letter, word and paragraph spacing; line width
  (60 to 120 characters) and alignment.
- **Reading ruler**: a one-, three- or five-line band that follows the
  pointer and the caret, as a highlight or as a mask that dims everything
  else; it works in documents, the Diagnostics report and every other
  reading area.
- **Colour**: high contrast; colour-vision palettes for red-, green- and
  blue-weak vision (the Okabe-Ito palette for the accent, status, severity,
  syntax and chart colours); saturation and greyscale.
- **Motion and images**: reduce motion (follow the system, on or off), hide
  images, underline links.
- **Zen mode** hides the chrome for reading and writing and keeps the
  status bar (in the desktop app the Run panel too); keyboard shortcuts
  (Settings > Shortcuts) switch profiles, step the text size and toggle the
  ruler and Zen mode.

Reading preferences change how a document is shown to you, nothing else:
Markdown and PDF export, sync and other people see the document unchanged.

| | |
|---|---|
| ![A runbook in Preview with the Dyslexia friendly profile: Lexend, wider letters and words, a 70-character column and the reading ruler highlighting one line](docs/screenshots/a11y-dyslexia.webp) | ![The same runbook with the Low vision profile: text at 150 %, the interface scaled too, high contrast, Atkinson Hyperlegible, links underlined](docs/screenshots/a11y-low-vision.webp) |
| ![The Focus profile: a three-line mask ruler over the runbook, colours toned down, images hidden](docs/screenshots/a11y-focus.webp) | ![Diagnostics charts of a synthetic sosreport with the Green-weak profile: the Okabe-Ito palette for the chart categories](docs/screenshots/a11y-colour-vision.webp) |

![Settings > Accessibility: the ready-made profiles and the reading aids](docs/screenshots/a11y-settings.webp)

Jacarium is designed to support WCAG 2.2 success criteria such as 1.4.1 Use
of Color, 1.4.3 Contrast (Minimum), 1.4.4 Resize Text, 1.4.8 Visual
Presentation, 1.4.12 Text Spacing and 2.3.3 Animation from Interactions. It
has not been audited for conformance; if something is in your way, please
[open an issue](https://github.com/jacarium/jacarium/issues). The screenshots
above are reproducible with synthetic content:
`npm run screenshots:accessibility`.

## Two ways to run it

**Desktop app.** Download the app, run it, write your first note.
Get it from the [latest release](https://github.com/jacarium/jacarium/releases/latest):

| System | File |
|---|---|
| macOS, Apple silicon (M1 and later) | `Jacarium-<version>-arm64.dmg` |
| Linux, x64 | `Jacarium-<version>.AppImage`, `jacarium_<version>_amd64.deb` or `jacarium-<version>.x86_64.rpm` |
| Linux, ARM64 | `Jacarium-<version>-arm64.AppImage`, `jacarium_<version>_arm64.deb` or `jacarium-<version>.aarch64.rpm` |
| Fedora / RHEL (COPR), x64 and ARM64 | `sudo dnf copr enable robincernin/jacarium && sudo dnf install jacarium` - updates arrive with `dnf upgrade` (RHEL 10 and its rebuilds: [EPEL](https://docs.fedoraproject.org/en-US/epel/) enabled first) |

- **Intel Macs**: there is no desktop download (a library the AI document
  search needs is only built for Apple silicon); use a self-hosted Jacarium
  in your browser instead.
- **macOS**: the app isn't signed with an Apple Developer ID yet, so the
  first time macOS says "Apple could not verify "Jacarium" is free of
  malware". Click **Done**, open **System Settings > Privacy & Security**
  and click **Open Anyway** next to Jacarium - once per installed version.
  More in [docs/DESKTOP.md](docs/DESKTOP.md#opening-the-app-on-macos).
- **Linux**: make the AppImage executable (`chmod +x Jacarium-*.AppImage`)
  and run it, or install the package: `sudo apt install ./jacarium_*.deb`
  (Debian, Ubuntu) or `sudo dnf install ./jacarium-*.rpm` (Fedora, RHEL) -
  or, on Fedora 42+ / RHEL 10 and its rebuilds, enable the COPR repository
  once (`sudo dnf copr enable robincernin/jacarium`) and `dnf` installs and
  updates it like any other package. On RHEL 10, AlmaLinux 10, Rocky 10
  or CentOS Stream 10 the package needs EPEL (`sudo dnf install
  epel-release`) for libXScrnSaver and the other desktop libraries - the
  downloaded `.rpm` needs that too.
  The Linux builds need a recent distribution: Ubuntu 24.04, Debian 13,
  Fedora 40, RHEL 10 or newer.
- **Verify your download**: each release lists the files' SHA-256 checksums
  in `SHA256SUMS.txt`, and GitHub records where each file was built:
  `gh attestation verify <file> --repo jacarium/jacarium`.

You can also build it from source: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

**Self-hosted.** Run it on your own server, such as a Raspberry Pi, open it
in your web browser, write your first note. A home server also keeps your
devices in sync. Three steps, on the server (Linux, with podman or Docker):

```bash
# 1. get the server command of the release and check it against the release's checksums
V=4.8.0
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/jacarium-server
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/SHA256SUMS.txt
sha256sum --check --ignore-missing SHA256SUMS.txt      # must say:  jacarium-server: OK
mkdir -p ~/.local/bin && install -m 755 jacarium-server ~/.local/bin/

# 2. install: asks for the address and port, pulls the signed image, prints the address and the setup code
jacarium-server install

# 3. open the address in a browser, enter the setup code, create your account
```

`jacarium-server update`, `backup`, `restore`, `users` and `doctor` look
after it from then on. Already running Jacarium in a container?
`jacarium-server adopt` takes it over with its data, address and certificate;
it also keeps working as it is. All of it:
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#quick-start-jacarium-server).

**Upgrading** a server from a version before 4.8.0: nothing has to be
changed. Make a backup, then update it the way you installed it - or hand
it to `jacarium-server` once. The steps for each way of installing, and how
to go back:
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#updating-from-a-version-before-480).

By hand instead, in two lines (the image is published on Quay for amd64 and
arm64):

```bash
mkdir -p ~/.config/jacarium/server/data
podman run -d --name jacarium --hostname jacarium --restart unless-stopped -p 127.0.0.1:8443:8443 -v ~/.config/jacarium/server/data:/data:Z,U quay.io/zerodayz/jacarium:latest
podman logs jacarium   # prints the one-time setup code for the first account
```

Then open https://localhost:8443 (the certificate is self-signed, so the
browser warns once). This publishes it on this machine only; to reach it
from other devices on your network, see
[Sharing it on your network](docs/SELF_HOSTING.md#quick-start-with-the-published-image).
Docker, updates and backups: [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).
Signing in through your own identity provider (OpenID Connect single sign-on) is optional:
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#single-sign-on-openid-connect).

More about the desktop app (profiles, Google Calendar, the connection
indicator, Files and the Run panel): [docs/DESKTOP.md](docs/DESKTOP.md).

## Built with security in mind

Security comes first in this project - see
[Security & supply chain](#security--supply-chain) above for what is signed,
attested and verified, and [SECURITY.md](SECURITY.md) for the policy.
Jacarium is also built test-first: tests are written before the code they
cover, including the tests for the security controls themselves.

## Your notes stay on your infrastructure

Jacarium is offline by default.

- **Where your data lives**: in your browser first; with a home server on
  your Raspberry Pi.
- **What we collect**: nothing.
- **Updates**: the app does not phone home. You can turn on a daily update
  check in Settings; it asks GitHub for the latest release and sends nothing
  about you (GitHub sees the request's IP address).
- **Export and backups**: export to Markdown, ZIP, JSON or PDF at any time
  (PDF in the desktop app).

**Important**

- For access away from home, connect to your home server through your own VPN.
- Traffic is encrypted, but stored data isn't, so use disk encryption such
  as FileVault or LUKS.
- You run and secure it yourself, without warranty under the AGPL-3.0 licence.

## Support Jacarium

Jacarium is free and open source. If it saves you time, you can support its
development:

- [Leave a tip on Ko-fi](https://ko-fi.com/robincernin)
- [Sponsor on GitHub](https://github.com/sponsors/zerodayz)

Found a bug or have an idea? [Open an issue](https://github.com/jacarium/jacarium/issues).

## For developers

- [Development and building](docs/DEVELOPMENT.md)
- [Developer guides](docs/README.md): adding a page, a tool or a game mode,
  and how to release
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md): reporting bugs, pull requests, coding
  standards and the test policy

## Licence

Copyright (C) 2026 Robin Cernin

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU Affero General Public License as published by the Free
Software Foundation, version 3.

This program is distributed in the hope that it will be useful, but WITHOUT ANY
WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
PARTICULAR PURPOSE. See the GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License along
with this program (the [LICENSE](LICENSE) file). If not, see
<https://www.gnu.org/licenses/>.

The fonts (Red Hat Text, Red Hat Mono, Sora, and the reading and code fonts of
Settings > Accessibility: Atkinson Hyperlegible, Lexend, OpenDyslexic,
Atkinson Hyperlegible Mono) are
under the [SIL Open Font License](https://openfontlicense.org); the workflow canvas is
[React Flow](https://reactflow.dev) (MIT); the document editor is
[CodeMirror](https://codemirror.net) (MIT), bound to live documents with
[y-codemirror.next](https://github.com/yjs/y-codemirror.next) (MIT) on
[Yjs](https://yjs.dev) (MIT). The interface is built with
[React](https://react.dev) (MIT) and its icons are
[Lucide](https://lucide.dev) (ISC); the desktop app runs on
[Electron](https://www.electronjs.org) (MIT), the central server on
[Node.js](https://nodejs.org) (MIT) and the backend on
[Python](https://www.python.org) (the
[PSF License Version 2](https://docs.python.org/3/license.html); the desktop
installers freeze it with PyInstaller, whose bootloader is GPL-2.0-or-later
with its bundling exception). The Diagnostics pages' icons are
[Font Awesome Free](https://fontawesome.com) (icons CC BY 4.0, fonts SIL OFL
1.1, code MIT - [its licence](https://fontawesome.com/license/free)).
The Windows and Linux builds ship Chromium's Hunspell spell-checking
dictionaries unchanged: English (US, UK, Australia) from SCOWL (its
permissive notice, with the affix rules under the BSD licence and parts
under the WordNet notice), Czech (GPL-2.0) and Slovak (GPL-2.0, LGPL-2.1 or
MPL-1.1, at your option) - the notice and the texts are in
[electron/spellcheck-dictionaries-NOTICE.txt](electron/spellcheck-dictionaries-NOTICE.txt)
and [docs/security/spellcheck-dictionaries.md](docs/security/spellcheck-dictionaries.md).
Every package that ships, with its licence text, is listed in the app under
Settings > About > "All open-source licences" (generated at build time from
the lock files and, for the backend, from the Python packages each build
really ships: what the container installs from `backend/requirements.lock`,
what the installers' PyInstaller bundle includes - with Python itself and,
in the installers, the PyInstaller bootloader).
