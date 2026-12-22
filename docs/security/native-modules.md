# Native modules

Jacarium builds no native code of its own, and until the integrated terminal it shipped no native Node.js module.
The audit gate rests on that: the `tar` decisions in `vex/decisions.yaml` are excepted because node-gyp never
runs (`tests/helpers/audit-exceptions.mjs`, `tarProvenanceGuard`: nothing that is packaged has a `binding.gyp`,
and the build asks for no rebuild from source). This file records the one native module there is now, why it does
not change that, and what has to be read again when it moves.

## The terminal's pseudo-terminal: `@lydell/node-pty` 1.2.0-beta.19 (added 2026-12-04 as 1.2.0-beta.18, moved 2026-12-22)

The Run panel's terminals (docs/DESKTOP.md, "Running code: the Run panel") need a pseudo-terminal, which is
native code on every platform. Three packages were looked at:

| Package | Version, published | Install script | `binding.gyp` | Prebuilt binaries | Provenance |
| --- | --- | --- | --- | --- | --- |
| `node-pty` (Microsoft) | 1.1.0, 2025-12-22 | `node scripts/prebuild.js \|\| node-gyp rebuild` | yes | macOS and Windows only: **Linux compiles with node-gyp** | registry signature; no attestation |
| `@homebridge/node-pty-prebuilt-multiarch` | 0.15.0, 2026-10-29 | `node scripts/prebuild.js \|\| node-gyp rebuild` | yes | macOS and Windows in the package; none for Linux in it | SLSA attestation, trusted publishing |
| `@lydell/node-pty` | 1.2.0-beta.18, 2026-10-24 | **none** | **none** | all six targets, one package per platform | registry signatures; no attestation |

`node-pty` and the Homebridge fork both carry a `binding.gyp` and an install script that falls back to
`node-gyp rebuild`. Either would make the guard's fifth check fail ("a native module is in the packaged tree:
@electron/rebuild would run node-gyp, whose headers are extracted before their checksum is compared"), and
rightly: on Linux `node-pty` 1.1.0 has no prebuilt binary, so node-gyp really would download and extract the
Node headers with `tar` - the path the excepted advisories are about. Using one of them would have needed new
`tar` decisions and a changed guard.

`@lydell/node-pty` is a repackaging of Microsoft's own package: "download the original node-pty npm package,
make one copy per supported platform, only include the relevant files", published as a wrapper with six
`optionalDependencies` (`@lydell/node-pty-<os>-<cpu>`, each with `os` / `cpu` set, so npm installs the one for
the machine). It has no install script, no `binding.gyp`, no dependency and never calls node-gyp. So the guard
stays true as it is, unchanged, with the module in the tree.

What was checked before it was installed:

- **Age.** Published 2026-10-24: 41 days old, past the 7-day rule (`.npmrc` `min-release-age`). `@xterm/xterm`
  6.0.0, `@xterm/addon-fit` 0.11.0 and `@xterm/addon-web-links` 0.12.0 (the terminal's screen, in the window)
  were published 2025-12-22. No exception to the cooldown was needed.
- **Signatures, audit.** `npm audit signatures`: every package has a verified registry signature. `npm audit
  --omit=dev`: 0 findings. `tests/npm-audit-clean.test.mjs` passes with the guard untouched.
- **Provenance.** None of the four has a provenance attestation (the policy asks for provenance "where it
  exists"). For the binaries, a stronger check stood in for it: **every binary of all six platform packages was
  compared, byte for byte, with the same file in `node-pty@1.2.0-beta.18`** - published by Microsoft's own npm
  account (`microsoft1es`) on 2026-10-23 - and found identical (`pty.node` for macOS and Linux, arm64 and x64;
  macOS's `spawn-helper`; Windows' `conpty.node`, `conpty_console_list.node`, `conpty.dll` and
  `OpenConsole.exe`), and so were the JavaScript files under `lib/`. What ships is Microsoft's build; the fork
  adds the wrapper's 60 lines that pick the platform package.
- **The version is a pre-release** ("1.2.0-beta.18", the fork's `latest`): the 1.2 line is where Microsoft's
  package gained Linux prebuilt binaries. It is pinned exactly in package.json (no range), so nothing moves it
  but a deliberate change.
- **Publisher.** One maintainer (`lydell`) publishes from his own account. The byte comparison above is what
  makes that acceptable: the fork is not trusted to build anything.

What holds it there (`tests/terminal-native-module.test.mjs`):

- the exact version in package.json; the lock's seven entries at that version with the tarball integrities
  that were reviewed; no `node-pty` anywhere in the tree;
- no install script, `binding.gyp`, `gypfile`, dependency or native source file in any `@lydell` or `@xterm`
  package, in the lock and in what is installed;
- the sha256 of every binary of the platform it runs on, pinned to the reviewed values;
- the tar provenance guard, imported from the gate's own helper and run unchanged, still passing;
- the build configuration below;
- only `electron/terminal-manager.cjs` loads the module, lazily and inside a `try`.

**Moving to another version** means repeating the comparison with the matching `node-pty` release and moving
the version, the integrities and the hashes in that test by hand. Dependabot will propose it; the test fails
until the review is done.

**1.2.0-beta.18 -> 1.2.0-beta.19 (2026-12-22).** The wrapper and its six platform packages were published by
`lydell` on 2026-12-14 between 18:44 and 18:49 UTC (seven days old on 2026-12-21 18:49 UTC; no exception to the
cooldown), `node-pty@1.2.0-beta.19` by Microsoft's account (`microsoft1es`) on 2026-12-01. The eight tarballs
were fetched with `npm pack --ignore-scripts` into a directory of their own (their sha512 is the registry's
`dist.integrity`), unpacked and compared; nothing of them was run:

- every file under `prebuilds/` of the six platform packages is byte for byte the same file of
  `node-pty@1.2.0-beta.19`: `pty.node` for macOS and Linux (arm64 and x64), macOS's `spawn-helper`, Windows'
  `conpty.node`, `conpty_console_list.node`, `conpty.dll` and `OpenConsole.exe`, and the two `.pdb` files (debug
  symbols, not loaded) beside the Windows modules. `conpty.dll` and `OpenConsole.exe` are also the bytes of
  1.2.0-beta.18; the other binaries are new builds;
- the JavaScript under `lib/` is Microsoft's (7 files per package, 12 on Windows), and the same as in
  1.2.0-beta.18 for the package installed here; only `package.json` and `README.md` are the fork's;
- the wrapper's `index.js` and `node-pty.d.ts` are unchanged from 1.2.0-beta.18, its `package.json` differs in
  the version alone; the platform packages have the same file list and the same `package.json` shape (no
  script, no dependency, no `binding.gyp`, no source file).

`tests/terminal-native-module.test.mjs` holds the new version, the seven integrities and the fourteen hashes.

## Build

- `package.json` `build.npmRebuild: false`: electron-builder never runs @electron/rebuild. Nothing needed
  rebuilding before (no native module) and nothing does now (N-API prebuilt binaries load in Electron as they
  are); the setting makes "node-gyp never runs" a property of the configuration instead of a consequence of the
  tree.
- `build.asarUnpack: ["node_modules/@lydell/node-pty-*/**"]`: a `.node` file must be a real file to be loaded,
  and on macOS node-pty starts every terminal through its `spawn-helper` executable, which it looks for under
  `app.asar.unpacked`.
- macOS: `scripts/mac-adhoc-sign.cjs` (the `afterPack` hook) signs every Mach-O file under the app bundle,
  inside-out; it finds the unpacked `pty.node` and `spawn-helper` by itself and its verification covers them.
- Each installer is built on its own platform (`.github/workflows/build.yml`: linux-x64, linux-arm64,
  macos-arm64 runners), so `npm install` brings the platform package that the installer needs. A build of
  another platform's app on a different one (a Linux host packing a macOS zip, say) has the building machine's platform
  package only: that app starts and works, and its Terminal tab says terminals are not available. CI needed no
  change.
- The container image (the web build) runs no terminal - the Run panel is the desktop app's - but the `npm ci`
  of its UI build stage (deploy/Containerfile) installs the Linux platform package too, because it is a
  production dependency of the one package.json. Nothing there loads it.

## The trust boundary

A terminal is a shell with the user's rights, by definition. The module only ever runs in the main process;
the window reaches it through the `terminal:*` channels of `electron/run-ipc.cjs`, which take a folder relative
to the Files folder and a terminal's id - never a program, a shell or a path. See docs/DESKTOP.md, "What running
code means".
