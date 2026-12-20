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
app: what you download can be traced back to the exact source and the exact
build that produced it, and you can check it yourself.

- **Traceable**: SLSA Build L3 provenance and SBOMs for every installer and
  the container image.
- **Signed**: the image with cosign, the release commit and tag with SSH.
- **Dependencies**: in general nothing younger than 7 days is installed.
- **Scanned**: CodeQL, the OpenSSF Scorecard, OSV-Scanner and Grype.
- **VEX**: every release says which scanner findings do not affect it.

**Verify this release**: the commands are in
[SECURITY.md](SECURITY.md#verify-this-release), with
[every control in detail](SECURITY.md#supply-chain-controls) and how to
report a security issue privately.

## What it does

Jacarium keeps your notes, cases and tools for technical work in one place,
and works offline by default.

- **Documents**: Markdown notes and runbooks with real-time collaboration.
- **Files and Run** (desktop app): [a folder on your disk and its code](#files-and-running-code-desktop-app).
- **Diagnostics**: an sosreport or a Kubernetes must-gather as charts and logs.
- **Tasks**: Taskwarrior tasks with projects, priorities and due dates.
- **Kanban**: boards for roadmaps and day-to-day work.
- **Workflows**: a visual builder for REST calls, SSH, conditions and loops.
- **Robin**: an AI chat for debugging, with your own model provider.
- **And more**: Jira search, calendars, quizzes, tools and a theme editor.
- **On a phone**: a self-hosted Jacarium in a layout made for phones.

| | |
|---|---|
| ![Workflow builder with a health check, a condition and a webhook](docs/screenshots/06-workflow-builder.webp) | ![Robin AI chat debugging a stuck Kubernetes rollout](docs/screenshots/07-robin-chat.webp) |

| | | | |
|---|---|---|---|
| <img src="docs/screenshots/phone-documents.webp" alt="A Kubernetes upgrade runbook open on a phone" width="200"> | <img src="docs/screenshots/phone-tasks.webp" alt="Taskwarrior tasks on a phone, one active with a running timer" width="200"> | <img src="docs/screenshots/phone-kanban.webp" alt="Kanban board on a phone, one column per screen" width="200"> | <img src="docs/screenshots/phone-workflow.webp" alt="A health-check workflow in the phone's view-only reader" width="200"> |

## Files and running code (desktop app)

The desktop app can show a folder of your disk next to your documents, and
run the code in it.

- **Files**: a folder tree with a code mode, viewers and Find in Files.
- **Run**: a code file or a Markdown code block, next to a terminal.
- **With your rights**: Jacarium does not sandbox what you run.
- **Self-hosted**: off by default; an administrator can turn both on.

More: [Files](docs/DESKTOP.md#files-the-files-of-a-folder),
[the Run panel](docs/DESKTOP.md#running-code-the-run-panel) and
[the server setup](docs/SELF_HOSTING.md#files-and-running-code).

| | |
|---|---|
| ![The Files section with a folder tree under Documents, a Python file open in the code mode, and the Run panel's Output tab showing what the file printed](docs/screenshots/files-code-run.webp) | ![A Markdown document in Preview with a Run button on its bash code block, and the block's output in the Run panel](docs/screenshots/run-code-block.webp) |

## Accessibility

Settings > Accessibility holds the reading aids, and a ready-made profile
sets them all at once.

- **Profiles**: Comfortable reading, Dyslexia friendly, Low vision, Focus,
  Red-weak, Green-weak, Blue-weak and Calm.
- **Text**: size, reading fonts, spacing and line width.
- **Reading ruler**: a band that follows the pointer and the caret.
- **Colour and motion**: high contrast, colour-vision palettes, reduced motion.

Every option: [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md).

| | |
|---|---|
| ![A runbook in Preview with the Dyslexia friendly profile: Lexend, wider letters and words, a 70-character column and the reading ruler highlighting one line](docs/screenshots/a11y-dyslexia.webp) | ![The same runbook with the Low vision profile: text at 150 %, the interface scaled too, high contrast, Atkinson Hyperlegible, links underlined](docs/screenshots/a11y-low-vision.webp) |

## Two ways to run it

**Desktop app.** Download it from the
[latest release](https://github.com/jacarium/jacarium/releases/latest) for
macOS (Apple silicon) or Linux (x64 and ARM64), or on Fedora / RHEL:

```bash
sudo dnf copr enable robincernin/jacarium && sudo dnf install jacarium
```

The files, the first start on macOS and the Linux packages:
[docs/DESKTOP.md](docs/DESKTOP.md#downloads).

**Self-hosted.** Run it on your own server, such as a Raspberry Pi, and
open it in your browser. A home server also keeps your devices in sync.

```bash
V=4.8.0
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/jacarium-server
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/SHA256SUMS.txt
sha256sum --check --ignore-missing SHA256SUMS.txt      # must say:  jacarium-server: OK
mkdir -p ~/.local/bin && install -m 755 jacarium-server ~/.local/bin/
jacarium-server install
```

Then open the address it prints and enter the setup code. Updates, backups,
[upgrading from before 4.8.0](docs/SELF_HOSTING.md#updating-from-a-version-before-480)
and single sign-on: [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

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
