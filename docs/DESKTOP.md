# The desktop app

Profiles, the Google Calendar integration and the connection indicator.

## The runtime

The desktop app runs on Electron (`electron` in package.json, pinned by its
lock file); Settings > About > Version shows the Electron, Chromium and
Node.js versions the running app has. Electron supports only its latest
three major versions, so a major that has fallen out of that window gets no
more security fixes: since 3.9.0 the app is built on **Electron 45**
(45.7.0: Chromium 156, Node.js 24.23.0), because 42 left the window when
45.0.0 was released on 2026-10-21. The desktop build stays on Electron's own
Node 24 (no Electron ships Node 26 yet). What that means for the platforms:
macOS 13 (Ventura) or later (Electron 44 dropped macOS 12), 64-bit Windows
and Linux only (Electron 44 dropped Windows 32-bit and Linux armv7l; the
builds here were x64 and arm64 already). A new Electron major is taken once
its release is seven days old, like every other dependency (the security
lane applies when it fixes a published advisory); the spell-checking
dictionaries are re-pinned to the same release's asset
([docs/security/spellcheck-dictionaries.md](security/spellcheck-dictionaries.md)).

## Downloads

The installers are on the
[latest release](https://github.com/jacarium/jacarium/releases/latest):

| System | File |
|---|---|
| macOS, Apple silicon (M1 and later) | `Jacarium-<version>-arm64.dmg` |
| Linux, x64 | `Jacarium-<version>.AppImage`, `jacarium_<version>_amd64.deb` or `jacarium-<version>.x86_64.rpm` |
| Linux, ARM64 | `Jacarium-<version>-arm64.AppImage`, `jacarium_<version>_arm64.deb` or `jacarium-<version>.aarch64.rpm` |
| Fedora / RHEL (COPR), x64 and ARM64 | `sudo dnf copr enable robincernin/jacarium && sudo dnf install jacarium` - updates arrive with `dnf upgrade` (RHEL 10 and its rebuilds: [EPEL](https://docs.fedoraproject.org/en-US/epel/) enabled first) |

There is no desktop download for Intel Macs (a library the AI document
search needs is only built for Apple silicon); use a self-hosted Jacarium in
your browser instead. Each release lists the files' SHA-256 checksums in
`SHA256SUMS.txt`, and GitHub records where each file was built:
`gh attestation verify <file> --repo jacarium/jacarium`
([SECURITY.md](../SECURITY.md#verify-this-release) has the other checks).

## Opening the app on macOS

The macOS app is not signed with an Apple Developer ID and not notarized:
both need a paid Apple Developer account, which the project does not have
yet. Since 4.5.3 the whole app is **ad-hoc signed** instead - a signature
without a certificate that seals the bundle (every file in it is covered,
so macOS can tell an intact copy from a changed one) but does not say who
made it. What you see after downloading the dmg and dragging Jacarium to
Applications:

1. The first time you open it, macOS says **"Jacarium" Not Opened - Apple
   could not verify "Jacarium" is free of malware...** Click **Done** (not
   Move to Trash).
2. Open **System Settings > Privacy & Security**, scroll to Security, and
   click **Open Anyway** next to the line about Jacarium; confirm with your
   password or Touch ID. From then on that copy opens normally.

Or, in Terminal, remove the download mark from the app yourself:

```bash
xattr -dr com.apple.quarantine /Applications/Jacarium.app
```

Either is needed once for each version you install: a new download is a
new, unverified file to macOS. Before you do it, you can check that the
download is the one the project built - `SHA256SUMS.txt` and
`gh attestation verify <file> --repo jacarium/jacarium`, as under
[Updates](#updates) - and that the app is intact:

```bash
codesign --verify --deep --strict --verbose=2 /Applications/Jacarium.app
```

4.5.2 and earlier carried no signature over the bundle at all; on recent
macOS a downloaded copy of those was reported as **"Jacarium" is damaged
and can't be opened**, with no Open Anyway. For those versions the `xattr`
command above is the way in - or install 4.5.3 or later.

Signing with a Developer ID and notarization - which make the app open
without any of this, and are what an app needs to update itself - are
planned for when the project has an Apple Developer account.

## Installing on Linux

Make the AppImage executable (`chmod +x Jacarium-*.AppImage`)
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

## Profiles (desktop)

The desktop app can keep several separate sets of data - documents, tasks,
boards, settings, API keys, SSH host keys, the RAG index, and the cloud
identity - in one installation. The **default** profile is what a
single-user installation always had (Electron's own data directory and
`~/.jacarium.env`); nothing moves. A **named** profile lives at
`~/.config/jacarium-<name>` with its own `backend/` home for the
Taskwarrior data, settings file and `known_hosts` (the real home's
settings file and `known_hosts` are copied in once on first use, never
moved), and its own home-server link, so two profiles on one machine can be
two accounts (or the same account twice).

Choosing: `jacarium --profile work` opens one (created if missing;
the old `INSTANCE_NAME=work` environment variable means the same, and
`./run.sh --profile work` passes it on in development). With one profile
the app opens it directly - there is no picker on a single-user desktop. With several, a small picker window opens first
(or the profile you ticked "always open"); File > Switch Profile... brings
it back. Settings > General shows the open profile. Two profiles can run
at the same time: each backend takes the next free port. One profile runs
once: starting the app again with a profile that is already open brings
the running window to the front and the new launch quits at once (nothing
else starts - two instances on one data directory would fight over the
same database). A lock left by a crashed instance does not block the next
start.

### Linking a desktop profile to your server

Settings > General > Home server (desktop app): enter the server's URL
(`https://pi.console`), your username and your password once. The main
process signs in, asks the server for a *device token* (its own
revocable secret, listed under your account's devices) and keeps it
encrypted with the OS keychain in the profile; the password is not stored.
From then on the profile's data synchronises with your account there
exactly as a signed-in browser's does (see "Your data follows your
account" below), through the main process with the token, and the team
features (the central server behind that home server) come with it.
"Unlink" revokes the token.

**The server's certificate.** A certificate the operating system trusts
(a public CA, or the server's local CA installed in the keychain) passes
as it is. Otherwise the desktop pins, when the profile is linked, the
**root of the server's own certificate authority** - fetched once from the
server (`GET /api/tls/root.crt`) over the connection that is trusted on
first use - and from then on verifies every presented chain against it
cryptographically (names, dates, every signature up to the root). A proxy
such as Caddy with `tls internal` renews its leaf certificate every 12
hours and its intermediate every week: both pass without a prompt, no
restart needed; a certificate from another authority is refused with the
warning that offers to trust it (then that authority's root is recorded).
A server that publishes no root (behind a proxy deployed without
`--proxy-ca-from`, see "Deploying") gets the 3.1 behaviour - the
certificate itself is pinned and a renewal asks again - and Settings >
General > Home server says so. A pin recorded by 3.0/3.1 (the certificate
itself) is upgraded to the root silently the first time the server still
presents that certificate; if it already renewed, the warning appears once
and "Trust new certificate" records the root.

**Trusting Caddy's root in a browser (and on a phone).** Browsers do not
pin; to stop them warning after every renewal, install the proxy's root
certificate once. Get it from the Caddy container on the server (`docker
exec caddy cat /data/caddy/pki/authorities/local/root.crt > caddy-root.crt`,
or `caddy trust` on the machine that runs Caddy; the console also serves it
at `https://<server>/api/tls/root.crt` once the deploy copied it there).
macOS: double-click `caddy-root.crt` (Keychain Access imports it into the
login keychain, or drag it into System), open the certificate, expand
Trust and set "When using this certificate" to Always Trust. iPhone/iPad:
AirDrop or mail the file, open it, Settings > General > VPN & Device
Management > install the profile, then Settings > General > About >
Certificate Trust Settings > enable full trust for the root. The desktop
app then validates the server through the system too and records no pin. Linking is per profile, so two profiles can be two
accounts, or the same account twice.

## Settings on your devices

Settings > Integrations and AI Providers (Jira, the AI providers and their
keys, the Ollama endpoint, the Default AI provider and model...) live in a
settings file, and there are two of them: this profile's own
(`~/.jacarium.env`, or the named profile's) and your account's on the home
server (the one the web app on your phone uses, resolved over the server
defaults every account inherits). A linked profile chooses which one it
runs on, as a whole, with the switch at the top of those two tabs:

- **This device** - the profile's own file, as always. The default until
  you decide otherwise, and the only choice while the profile is not linked.
- **My account** - your account's settings on the home server. The desktop
  then runs on them entirely, API keys included: the main process fetches
  them with the device token (`GET /api/settings/effective`, a route only a
  linked device may call, audited on the server by key name), keeps the
  secrets in the OS keychain for offline starts, and hands them to the
  local backend in memory - nothing is written to a plain file, the window
  never receives a secret value, and the log never carries one. A change
  made on your phone reaches the desktop with the next synchronisation
  cycle; a change made here is saved to your account at once. Each field
  shows where its value comes from: *your account*, *everyone* (the server
  defaults) or *not set*. Save refuses a key another device changed since
  the dialog loaded ("Changed on another device - reload") instead of
  overwriting it.
- **Everyone** - the server defaults. Read-only, unless you administer the
  server: then Save asks for your password (the step-up) like the other
  administrative actions from a linked desktop.

There is no mixing: with My account the profile's own file is not
consulted at all (it stays on disk, untouched), and switching back to This
device takes effect at once. Unlinking the profile, a revoked device, a
sign-out elsewhere that ends the token, or deleting the profile removes the
account's settings from this device and puts it back on This device.

"localhost" in an endpoint means the device that makes the call: with My
account, `http://localhost:11434` for Ollama points the desktop at its own
Ollama and the server at the server's own when your phone asks. Use an
address every device can reach (`http://ollama.lan:11434`) to share one.

When a profile is linked (and once for profiles linked before this
version), the dialog offers to **copy this device's settings to your
account**: every key of the profile's file, plain values and secrets by
name, each with a checkbox; a key the account already sets is shown with
both values and kept unless ticked. Copy puts the chosen keys on the
account and switches the profile to My account; Not now leaves it on This
device (the offer stays reachable from Settings > General > Home server).

## Keyboard shortcuts

Settings > Shortcuts lists every keyboard shortcut and lets you change it.
By default the editor has Find (Ctrl+F / ⌘F) and Italic (Ctrl+I / ⌘I),
the Documents page Find in files (Ctrl+Shift+F / ⇧⌘F), the workflow canvas
undo, redo, F / Shift+1 to fit, Tab to quick-add a node and Ctrl/⌘+C / V
for nodes, the JQL Search page Ctrl/⌘+Enter to open the query in Jira, and
Ctrl/⌘+K opens the command palette everywhere; the desktop menu keeps
Settings (⌘,), Toggle Sidebar (⌘B) and zoom. The desktop app's Run panel
adds Run file (Ctrl+Alt+R / ⌥⌘R, and F5), Run the code block at the caret
(Ctrl+Alt+Enter / ⌥⌘↵), Show / hide the Run panel
(Ctrl+`), New terminal (Ctrl+Shift+`) and, on Windows and Linux, Copy
and Paste in a terminal (Ctrl+Shift+C / V). Opening a page by keyboard,
Bold, Insert link and Find and replace have no shortcut until you give
them one (the old Ctrl+Shift+<letter> page shortcuts collided with copy in
Linux terminals).

**Change** records the next combination you press: a shortcut the system
or the browser keeps (⌘Q, ⌘W, Alt+F4, Ctrl+T...) is refused, one that
another action already uses offers to take it over, and one that is a
habit on Linux (Ctrl+Shift+C is copy in terminals) warns. **×** removes a
shortcut, **Reset** puts one back, **Reset all** puts everything back. Esc
cancels the recorder; Backspace clears.

Shortcuts are stored on the device - the desktop profile's own settings
file, or the browser - not in your account's settings, so each machine
can have its own; they never travel with "Copy this device's settings to
your account". A shortcut is bound to the physical key: switch keyboard
layouts and it stays where your fingers are, while its label follows the
layout (on an AZERTY keyboard the key next to Tab shows as A). Tab and
Shift+Tab in lists and the Reload / Full screen menu items cannot be
changed. Phones have no shortcuts to edit, so the entry is not shown there.

## Google Calendar

The Calendars page shows your Google calendars and syncs their events into
the app. Google Calendar is optional: until it is set up and connected the
page shows a calm "Google Calendar isn't set up" / "Connect Google Calendar"
state, nothing is contacted, no sync runs in the background and no error
toast appears. Any cached calendars and events stay readable.

**1. Create the OAuth client (once, in Google Cloud).** In the
[Google Cloud Console](https://console.cloud.google.com/apis/credentials)
pick (or create) a project, enable the **Google Calendar API** (APIs &
Services > Library), then under Credentials create an **OAuth client ID**
of the **Desktop app** type. If the consent screen asks for a user type,
External with your own Google account added as a test user is enough.
Copy the client ID (`...apps.googleusercontent.com`) and the client secret
(`GOCSPX-...`). The "Desktop app" type matters: the sign-in opens a browser
on the machine that runs the backend and receives Google's redirect on a
local port there (`http://localhost`), which only that client type allows.

**2. Paste them in Settings > Integrations > Google Calendar** (the "Open
Google Calendar settings" button on the Calendars page takes you to
Settings > Integrations). The desktop app stores them in `~/.jacarium.env`
(`GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`; the secret
is write-only - the dialog only shows whether one is stored). The page
re-reads the settings as soon as you save, no restart.

**3. Connect.** Press **Connect Google Calendar** on the Calendars page.
The backend starts the Google sign-in and the app says "Complete the
sign-in in your browser": a browser window opens on this machine, you pick
the Google account and grant calendar access, and the token is saved as
`~/.jacarium-gcal-token.pickle` (mode 0600). The page then lists your
calendars; Sync All and the five-minute auto-sync run from then on. If
the sign-in fails, the toast carries the backend's actual message (an
unconfigured client, a sign-in already in progress, a timeout after five
minutes). Disconnect with Revoke from the calendar's context menu, or
delete the token file.

**In a browser on the home server the sign-in is not available yet.**
The InstalledAppFlow above opens a browser on the backend's machine - in
the container, not on yours - so the Calendars page in the browser shows
"Connect Google Calendar from the desktop app" and the server refuses the
sign-in with a clear message (HTTP 501). Connecting there would need a
web OAuth flow: an OAuth client of the **Web application** type whose
registered redirect URI is `https://<your console>/api/calendar/oauth/
callback`, the server redirecting you to Google with a state value bound
to your session, and the token saved per account under the account's home.
The desktop app keeps the Desktop-app flow either way.

## Spell checking

The Documents editor underlines misspelled words as you type and leaves
code alone: fenced and indented code blocks, inline code, links and the
`[[toc]]`-style directives are not checked. Right-click a flagged word for
the suggestions and "Add to dictionary"; Settings > Editor turns
the checking off and on, lists the custom words and, on Windows and Linux,
chooses the languages. (In a browser the browser's own checker does the
underlining; Shift + right-click opens its menu with the suggestions.)
The custom words are part of the database export (Settings > General >
Export database: a `customWords` field; importing a file merges them into
the dictionary, keeping what is there, and an older export without the field
imports as before), and Settings > Editor exports them on their own as
`jacarium-custom-words.txt` (one word per line, UTF-8) and imports such a
file (or a JSON array) - merged, with the count of words added, already
there and skipped (anything that is not a single word of 1-64 characters).

The desktop app uses Electron's spell checker (Chromium's). On macOS that is
the system's own checker, which follows the languages in System Settings. On
Windows and Linux it needs a Hunspell dictionary per language, which Electron
would normally download from Google's CDN the first time; Jacarium ships them
instead - English (US), English (UK), English (Australia), Czech and Slovak - and copies them into
your profile's `Dictionaries` directory when it starts, so no request leaves
the machine for them. Their origin and checks are in
[docs/security/spellcheck-dictionaries.md](security/spellcheck-dictionaries.md).
A language that is not shipped is not checked (and not fetched).

## Updates

The desktop app does not look for new versions by itself. Jacarium is
offline by default, so the check is a setting you turn on:
Settings > About > Updates > "Check for updates automatically". With it on,
the app asks GitHub once a day for the latest release
(`https://api.github.com/repos/jacarium/jacarium/releases`, a plain
unauthenticated request: nothing about you or the app is sent, GitHub sees
the request's IP address). "Check now" there, and Help > Check for
Updates..., make that one request when you click, whether the automatic
check is on or not. The request goes through Electron's networking, so the
system proxy applies; offline, or when GitHub cannot be reached, nothing
happens and the next check waits its turn.

When a newer release is out, a window shows what changed in every version
since yours (the release notes from the changelog) with a Download button
for your installation - the dmg on macOS; on Linux the AppImage when the
app runs as one, else the deb or rpm of your distribution - and "Skip this
version", which keeps that version quiet until the next one. The setting,
the last result and the skipped version are kept per profile
(`update-check.json` under the profile's data directory).

The app does not install updates itself: macOS needs a signed and notarized
app for that, and a deb or rpm belongs to the package manager. Download the
file, verify it if you like (the release carries `SHA256SUMS.txt` and a
build provenance: `gh attestation verify <file> --repo jacarium/jacarium`),
and install it over the old one; your data stays where it is.

## Connection indicator

The icon at the right end of the status bar - the bar along the bottom of
every window, on every page - shows whether this client is connected to its
**home server** - nothing more, and there is no setting behind it. The same
bar holds the debug line (Settings > General) and, in zen mode, the Zen item
("Zen · Esc to leave": a click leaves zen);
at its left a page may show its own items (Documents: the line and column,
the language and the encoding; for a file also its line endings; for an
image, a PDF or an audio file what its viewer shows). Zen mode keeps this
bar whole, under the content, and it is the only zen element that stays on
screen: there is no separate zen bar or label. On a phone there is no bar: the indicator sits right
above the bottom navigation bar. While the active tab is a file of the Files
section the indicator is not shown at all: a folder of files is not
synchronised by Jacarium (see "Files"), so there is no state to show. It is
back as soon as a document is the active tab.

- **Online** (a green cloud): the account's data is synchronising with the
  home server - a desktop profile linked in Settings > General > Home
  server, or a browser signed in to the server. While a cycle runs the icon
  spins; a number next to it counts the changes waiting to be sent; a click
  synchronises now.
- **Offline** (a crossed-out cloud, amber): not connected, and the tooltip
  says why - "Not linked to a home server" (desktop), "Not connected to your
  home server" (a browser without a session), "Home server unreachable", no
  network, or a session / device token that has expired. Nothing is blocked
  while offline: changes are kept on this device and synchronise when the
  connection is back.
- **Update required** (red): the versions of the desktop app and the home
  server do not match, so synchronisation is paused (see "Home server").

The integrations - the team features through the central server, Jira,
Google Calendar, remote AI providers, workflow REST/SSH nodes, URL fetching
and WHOIS - simply work when they are configured. The app's own assets are
bundled (no CDN), so it also works without internet access.

## Files: the files of a folder

The Documents page can show a second library next to your documents: the
files of a folder you pick - Markdown, every other text file, images, PDFs
and audio. It is a desktop-app feature (the browser
build shows it disabled in the menu).

- **Turning it on.** The sidebar shows **Documents** by default. Open a section's
  menu (≡) > **View** and check **Files** (and **Templates**, if you want that
  section too). The first time, Jacarium asks for the folder: pick an existing
  folder of Markdown files, or start a new empty one. Unchecking Files only
  hides the section: nothing on disk changes, and the folder is remembered.
  At least one section always stays visible.
- **Two separate libraries.** Documents live in the local database; Files live in
  your folder. Nothing is copied, merged or moved between them, and dragging
  from one section to the other does nothing. Tabs of both sit side by side;
  a file's tab shows the folder it is in.
- **Folders, not categories.** The Files tree is the folder tree, at any
  depth: New File, New Folder, Move to Folder, Rename (the file or folder on
  disk), Duplicate and Delete, which moves to the system trash (restore from
  there: Put Back in the Finder, Restore in the Recycle Bin). On a self-hosted
  server there is no system trash: Delete moves into the folder's own Trash,
  and the section's menu has **Trash** - with how much is in it, such as
  "Trash · 12 items, 340 MB" - which lists what was deleted (name, where it
  was, when, size) and offers Restore, Delete permanently and Empty Trash;
  what is in the Trash still uses space until it is deleted permanently. A
  file's name is its name. Symbolic links are neither shown nor followed.
- **Large folders.** There is no limit on how many files the tree shows. A
  folder's contents are read when you open it (folders first, then names in
  natural order), and only the rows in view are drawn, so a folder with tens
  of thousands of files opens and scrolls at once.
- **Every file is listed; text, images, PDFs and audio open.** Like an IDE's
  explorer, the tree lists all the files of the folder, each with an icon for
  its type.
  **Hidden files** - a name that starts with a dot, such as `.gitignore`,
  `.venv` or `.git`, plus `node_modules` and `Thumbs.db`, and everything
  inside such a folder - are left out until you check **Show hidden files**
  in the section's menu (off by default, remembered on this device; the same
  in the desktop app and on a server). Shown, their names are muted, and
  they are files like any other: open, rename, move, delete. An open tab
  stays open when you turn it off again, and a file or folder you name with
  a dot stays in the tree until the app is closed.
  Even when shown, `.git`, `.hg`, `.svn`, `node_modules`, `.obsidian`,
  `.DS_Store` and `Thumbs.db` are listed one folder at a time only: Find in
  Files does not search them, Move to Folder does not offer them, changes
  inside them are not watched, and no new file or folder can take one of
  those names. Never shown: the app's own temporary files of a save and, on
  a server, the folder's trash (`.trash`) and your keys (`.ssh`,
  `.git-credentials`). What a click opens:
  - `.md` / `.markdown`: the Markdown editor, with its preview;
  - **any other text file**: the same editor in its **code mode** (below);
  - **images** (png, jpg, jpeg, gif, webp, svg, bmp, ico, avif): the image
    viewer;
  - **PDFs**: the PDF viewer;
  - **audio** (mp3, m4a, aac, wav, ogg, oga, opus, flac, weba, and a webm
    that holds audio only): the audio player. A `.webm` is looked into: one
    with a video track is not opened;
  - anything else (archives, office documents, executables, video, fonts,
    databases, or a file whose bytes are not text) says "Opening .xyz files
    isn't supported yet" in the status bar, with **Reveal in Finder** (**Show
    in Explorer** on Windows, **Show in Files** on Linux); nothing is opened
    and the file is never read or written by Jacarium.

  Rename, Move to Folder, Duplicate, Delete, multi-select and drag and drop
  work for every file. **Preview** and **Preview in Right Pane** are offered
  for Markdown only.
- **A file's name is what you type.** New File starts as "Untitled.md" with
  "Untitled" selected. A name typed with an extension is used exactly as
  typed - `script.py`, `config.yaml`, `notes.txt`, `.env` - and the file
  opens in the mode of that name. `.md` is added only to a name with no
  extension at all ("Plan" becomes `Plan.md`), and not to well-known names
  that have none (`Makefile`, `Dockerfile`, `LICENSE`, `Jenkinsfile` ...).
  Rename never adds or changes an extension: renaming `a.md` to `a.txt`
  switches its tab to the code mode, and renaming it to `a` leaves it `a`.
- **What counts as text.** A file is text when its bytes are, not when its
  extension is on a list: valid UTF-8 without a NUL byte (with or without a
  BOM), or UTF-16 with a byte order mark (LE or BE). Latin-1 and the other
  8-bit encodings, UTF-16 without a BOM and UTF-32 are refused ("This file is
  binary or uses an unsupported encoding") rather than guessed at - a wrong
  guess would rewrite the file in another encoding on the first save. The
  first 64 KB decide quickly; the whole file is then checked before it opens.
- **Code mode.** A text file that is not Markdown gets syntax highlighting
  for its language and none of Markdown's furniture: no preview, no section
  line, no formatting buttons, no `/` menu, no templates, no spell checking.
  Its toolbar has Find, Find and replace and Word wrap. Tab indents (with the
  file's own unit: tabs stay tabs) and Shift+Tab outdents; Esc then Tab moves
  the focus out of the editor. The language comes from the file's name:
  CodeMirror's language registry (about 140 languages - JavaScript,
  TypeScript, Python, Go, Rust, C/C++, Java, Kotlin, C#, Ruby, PHP, Swift,
  Lua, R, SQL and its dialects, HTML, CSS/SCSS/Less, Vue, JSON, YAML, TOML,
  XML, shell, PowerShell, Dockerfile, Nginx, Protobuf, diff ...) plus names
  such as `.env`, `.gitconfig`, `.zshrc`, `Containerfile` and `Pipfile`. A
  language an IDE knows but CodeMirror has no grammar for (Makefile, Batch,
  Terraform/HCL, GraphQL, Elixir, Zig ...) is named in the status bar and
  shown as plain text. Click the language in the status bar to choose
  another one for that file; the choice is remembered on this device.
  The full table of languages, with what each gets, is in
  [FILES_LANGUAGES.md](./FILES_LANGUAGES.md).
- **Code completion** (Settings > Editor > Code completion, on by default
  for code files). Suggestions appear as you type; Ctrl+Space opens the list,
  the arrows move, Esc closes, and Tab or Enter - "Accept with" - takes the
  suggestion (the other key keeps its usual meaning). What is suggested
  depends on the language: its own completion where the language package has
  one (JavaScript and TypeScript: the names in scope, keywords, snippets;
  CSS, SCSS, Less: properties and values; HTML, Vue, PHP: tags and
  attributes; Python: the file's names, keywords, builtins; SQL: keywords;
  Go, Jinja, Liquid ...), the language's keyword list plus the words of the
  file where it has only a list (shell, C#, Kotlin, Scala, R ...), and the
  words of the file otherwise (JSON, YAML, TOML, plain text ...). It is off
  in very large files (above the second Auto save size tier: 100,000 lines by
  default). Markdown is unchanged; "Suggest words in Markdown" turns word
  suggestions on there too. Completion is local: there is no language server.
- **Saving never reformats.** A text file keeps its encoding, its BOM, its
  line endings (LF, CRLF or CR - a file that mixes them keeps each untouched
  line's own), its final newline or the lack of one, and its permissions. The
  bytes change only where you typed. The status bar shows the language, the
  line and column, the encoding and the line endings.
- **Images.** Centred on the theme's neutral surface, with a checkerboard
  behind transparent parts (switchable). The toolbar zooms out and in, shows
  the zoom, fits the image to the pane, shows it at its actual size and
  rotates it. View > Zoom In / Zoom Out / Actual Size (Cmd/Ctrl + / - / 0)
  act on the image while its pane is the active one (otherwise on the
  interface, as before); pinch or Cmd/Ctrl + wheel zooms at the pointer; a
  zoomed image pans by scrolling or dragging. The status bar shows the pixel
  dimensions, the file size and the format. Images up to 64 MB are shown. An
  SVG is shown as a picture, never as markup, so nothing inside it can run.
- **PDFs.** The pages one under the other, drawn as you reach them. The
  toolbar has zoom out / in, Fit width, Fit page, Actual size, previous /
  next page, a page field (type a number, Enter), Rotate and Find
  (Cmd/Ctrl+F; Enter next, Shift+Enter previous). Home / End go to the first
  / last page. Text can be selected and copied. The status bar shows the
  page, the zoom and the size. A PDF's JavaScript never runs, its links are
  not clickable, its forms are not interactive, and nothing is fetched from
  the network. PDFs up to 128 MB; password-protected PDFs are not shown.
- **Audio.** One player bar in the middle of the pane with the file's name
  above it: play / pause, the time, the seek bar, mute, the volume and the
  speed. Space (or K) plays and pauses, Left / Right seek 5 seconds (Shift:
  30), M mutes, Up / Down change the volume. A tab that is playing shows a
  speaker (crossed out when muted); right-click the tab for **Mute tab /
  Unmute tab** and **Pause**. Playback continues when you switch tabs and
  stops when the tab closes; one tab plays at a time (starting another pauses
  the first). The status bar shows elapsed / total, the format and the size.
  Audio up to 128 MB.
- **Viewers are read-only**, and a file changed by another app is loaded
  again in place: an image keeps its zoom, a PDF its page and zoom, an audio
  file its position.
- **The selection says where new things go.** Click a folder, a file or the
  empty strip under the last row (the folder itself) to select it. The
  folder's path is in the section's menu ("Folder: …"). New File and New Folder (the +,
  the section's menu) create inside the selected folder, beside the selected
  file, or at the top level; the menu names the target. The new item appears
  where it landed with its name ready to type. Right-click a folder for New
  File / New Folder inside it. Keyboard: Up and Down move the selection,
  Right and Left open and close a folder, Enter opens a file or toggles a
  folder, F2 renames, the context-menu key (or Shift+F10) opens the row's
  menu. While the tree has the keyboard's focus an outline is drawn around
  the whole list. The Documents section works the same way: click a category
  to select it, and New Document creates there ("New Document in Runbooks").
- **Selecting several rows.** In Documents, Templates and Files:
  Cmd/Ctrl-click toggles a row, Shift-click selects a range, or choose
  **Select multiple** in the section's menu (on a phone: hold a row). The
  status bar says "N selected · Esc to cancel". Right-click a selected row
  for the selection's actions: Documents - Export, Move to Category, sharing
  and Delete; Templates - Delete; Files - Move to Folder and Delete (to the
  trash; folders can be selected too). Right-clicking another row makes that
  row the selection. Esc, a click on the empty area or an action ends it;
  Cmd/Ctrl+A selects everything in the section, Space toggles the focused
  row. One section selects at a time. A bulk move in Files never replaces a
  file: an item whose name is taken is left where it is, reported by name,
  and stays selected. **Move to Category** for a selection is the same
  submenu as for one document (search, the categories, **Create New**); it
  moves every selected document. The Workflows list, the Kanban boards and
  the Tasks page's instances and filters select the same way (Cmd/Ctrl-click,
  Shift-click, Esc, Cmd/Ctrl+A, right-click a selected row, **Select
  multiple** / **Cancel selection** in the list's menu, the same status bar
  line), with the same Move to Category submenu and Delete Selected. No list
  has a header button for selecting.
- **The file is the text.** The editor shows and saves the raw file. Front
  matter is optional and is yours: it is shown as text and written back
  exactly as it is. The file's encoding and line endings are kept (see
  "Saving never reformats"); a text file larger than 32 MB is not opened
  ("This file is too large to open here"). A file
  tab uses the same editor and preview as a document, so long files get the
  same treatment (the virtual preview, the background lexer).
- **Saving.** Settings > Editor > **Files: Auto save** chooses when a file is
  written: After delay (the default, 1 s), On focus change, On window change
  or Off (Cmd/Ctrl+S only; Cmd/Ctrl+Alt+S saves all). Under Advanced, big
  files are saved less often: above 20,000 lines after 3 s, above 100,000 on
  focus change, above 500,000 only when you ask. A file that changed shows
  an **M** on its row and its tab ("Unsaved changes", "Changed outside
  Jacarium", or both) and the status bar says "Unsaved". Documents are saved
  as before.
- **Every file tab keeps its own unsaved text.** Switching tabs never asks
  and never loses an edit: a tab you leave keeps what you typed - with its
  undo history, selection and scroll position - and keeps its **M**. The
  Auto save rule applies per tab (After delay and On focus change write the
  tab as you leave it; Off and On window change keep it unsaved).
  Cmd/Ctrl+S saves the tab you are in, Cmd/Ctrl+Alt+S every unsaved tab.
  Closing an unsaved tab, closing Files or closing the window asks Save /
  Don't Save / Cancel when Auto save would not write it by itself. If a file
  changes on disk while its tab holds unsaved text in the background, its
  **M** turns red and **Keep mine / Reload theirs** is asked when you go to
  the tab; nothing is overwritten meanwhile. Unsaved text is kept in memory
  for open tabs only (above 100,000 lines a tab keeps its text and place but
  not its undo history when you leave it).
- **File operations ask before they touch unsaved text.** Renaming, moving,
  duplicating or deleting a file with unsaved changes - or a folder or a
  selection that holds one - asks once, listing the files: **Save and
  continue**, **Discard and continue** or **Cancel**. Discard goes on with
  the file as it is on disk (a delete moves it to the Trash as it is).
  Nothing is saved silently.
- **Edits made in other apps.** With "Watch the folder" on, an open file
  reloads when it changes on disk and the status bar says so. If you have
  unsaved edits, nothing is overwritten on either side: a notice asks
  **Keep mine** or **Reload theirs**. A file that changed outside is marked
  **M** in the tree (and on its tab) until you open it. On Linux the app
  watches each folder the tree shows (not `.git`, `node_modules` and the
  other hidden-by-default folders, and no file on its own), so a large
  repository does not use up the system's file watches
  (`fs.inotify.max_user_watches`). If the limit is reached, or the
  folder is on a network or FUSE mount (NFS, SMB, sshfs), which reports no
  changes made elsewhere, the folder is compared every few seconds
  instead: changes still arrive, a little later. The same happens when
  Linux refuses the watch altogether because the session has used up its
  inotify instances (`fs.inotify.max_user_instances`, 128 by default and
  shared by every program you run; `sudo sysctl
  fs.inotify.max_user_instances=1024` raises it), or because another
  program - an IDE, typically - already holds nearly all of
  `fs.inotify.max_user_watches`. The app says so in its window: while
  a limit keeps the folder from being watched, the status bar shows
  **File watch limit reached**. A click opens a small panel: the limit,
  how much of it is in use, which program holds most, and the fix -
  close that program, or raise the limit with the command shown. Files
  goes back to watching by itself, within a minute, once the limit is no
  longer reached, and the item disappears.
- **Not synced by Jacarium.** Home-server sync, sharing, live collaboration,
  locks, exports, the Media Library, tasks created from a document and
  `[[...]]` document links belong to Documents (the local database). To sync a folder, use the tool
  you already use on it (Git, iCloud, Dropbox, Syncthing, Obsidian Sync).
  Nothing on a file's tab or in the status bar marks this: the tab shows the
  file's folder, and the status bar's connection indicator is hidden while a
  file is the active tab.
  Find in Files' "Search in" list starts with Everywhere (Documents and
  Files, the default), then a Documents group (All Documents, each category)
  and a Files group (All Files, each top-level folder, which covers
  everything nested in it). In Files it searches every text file (not
  images, PDFs, audio or other binaries; files over 16 MB are skipped).
  Templates are not searched.
- **If the folder is missing** (an unplugged disk, a moved folder) the Files
  section says "Folder not found" with **Locate…** and **Close**; the files'
  tabs are kept, marked unavailable.
- **Links to files**: `[[file:Runbooks/Incident triage.md]]` links to a file
  by its path from the Files folder (`/file`, typing `[[file:`, or Insert >
  Link to file opens a search by name); `[[file:path|text]]` sets the text.
  It works in a document and in a Markdown file alike, and so does a link
  to a document (`[[doc:...]]`, `/link`). Clicking one in the preview opens
  the file in Files. A file has no permanent id: after a rename or a move
  the link shows **File not found** until it is picked again. Where Files
  is not available the link shows the file's name and says so.

The folder is chosen with the system's folder picker and remembered per
device, per profile; it is not part of what synchronises. The app only ever
reads and writes inside that folder. What an opened file can and cannot do
(an SVG, a PDF with scripts or links) is described in
[security/files-viewers.md](./security/files-viewers.md).

![A PDF from the Files folder in the PDF viewer, with the page and zoom in the status bar](screenshots/files-pdf.webp)

![Find in Files with the scope Everywhere: matches from documents and from files of the folder, with a preview of the selected match](screenshots/find-in-files.webp)

## Running code: the Run panel

![The Run panel's Terminal tab: a shell in the Files folder with a few commands and their output](screenshots/files-terminal.webp)

The desktop app can run a code file of the Files section the way an editor
does: press **Run**, read the output under the editor. It is a desktop-app
feature; the phone layout has no Run panel, and a browser has one only on a
self-hosted server that provides it (there programs run in the server's
runner: [SELF_HOSTING.md](SELF_HOSTING.md#files-and-running-code)).

- **Run.** A code file that an interpreter on this device can run has a Run
  button, the first one of its toolbar, and **Run file** in its menu (the
  file's row in the Files tree, its tab). While it runs the button is Stop.
  Images, PDFs, audio files and other files that are not text have no Run. The shortcut is Ctrl+Alt+R / ⌥⌘R, and F5.
  Python, JavaScript (Node.js, Deno, Bun), TypeScript (Deno, Bun), shell
  (`.sh`, `.bash`, `.zsh`), Ruby, Perl, PHP and Go (`go run`) are known;
  an interpreter of your own adds any other extension.
- **The file is saved first.** Run writes the file's unsaved edits to disk
  before it starts, whatever Files: Auto save says, Off and the rules for
  large files included: what runs is what the editor shows. That holds for a
  file whose tab is open but not in front too (its unsaved text is saved). If the save cannot happen (the file changed on
  disk: the editor asks Keep mine / Reload theirs), nothing is run.
- **The panel.** The Run panel is the bottom panel of the content: it starts
  where the editor starts and ends where it ends, above the status bar, never
  under the sidebar or a side panel. Drag its top edge to resize it. The
  status bar's **Run panel** button and Ctrl+` show and hide it (on a Mac that
  is the Control key). Its height and whether it is open are remembered on
  this device. Zen mode keeps it, and the status bar under it: Run file, a
  code block's Run button, the shortcuts and the terminals work in zen, with
  the panel's open state and height the same in and out of zen; a program
  started on one side of zen keeps running on the other.
- **Output.** The Output tab shows the command as its first line, then what
  the program writes as it writes it. Error output (stderr) is in the error
  colour; a program's own terminal colours are shown with the theme's colours.
  The last line says how it ended: the exit code and how long it took, or
  that it was stopped. While it runs, the line under the output sends what
  you type to the program's input, and **End input** ends that input (what
  Ctrl+D does in a terminal). **Stop** ends the program; **Run again** starts
  it again; **Clear** forgets a finished run. Each file has one run at a
  time; with several, the list at the panel's top right chooses which one is
  shown. The output keeps the newest 1,000,000 characters of a run and says
  when the start was dropped, so a program that prints without end cannot
  fill the memory.
- **Terminal.** The panel's second tab holds terminals: your login shell on a
  real terminal, started in the Files folder (or in the folder of the file
  you are in: Settings > Interpreters > New terminals start in). **+** opens
  another one (Ctrl+Shift+`), the list switches between them, the pencil
  renames, the bin closes a terminal and ends what runs in it. A terminal
  keeps running when the panel is closed, in zen mode and across a reload of
  the window; a shell that exits takes its terminal with it. Right-click for
  Copy, Paste, Select All and Clear. On macOS ⌘C and ⌘V copy and paste; on
  Linux and Windows Ctrl+C belongs to the program, so copy and paste are
  Ctrl+Shift+C and Ctrl+Shift+V (Settings > Shortcuts > Terminal). While a
  terminal has the keyboard, the keys are the program's: the app's own
  shortcuts stand aside, except the panel's toggle, New terminal and, on a
  Mac, the ⌘ shortcuts. A link in the output opens in your browser with
  ⌘-click / Ctrl-click. The terminal uses the theme's colours and the code
  font and follows the Interface text size; its scrollback is 5,000 lines.
- **Run in: Output or Terminal.** Settings > Interpreters > **Run in**
  chooses where Run goes. Output (the default) is the tab described above.
  Terminal starts the program in a terminal of its own, one per file: it can
  ask questions, draw and use colours as in a terminal, says how it ended,
  and stays until you close it. Either way the interpreter is started
  directly with the file as one argument; no shell reads a command line.
- **Which interpreter.** For a file that can be run, the status bar shows its
  interpreter right after its language ("Python   Python 3.12.7 (.venv)"). Click it to choose another: the
  choice is remembered for that file. **Use for ... files in "folder"**
  remembers it for the file's folder instead, and then it applies to every
  file inside; **Use the default** forgets a choice. With nothing chosen, a
  virtual environment of the Files folder comes first, then the default you
  set per language, then the first one found.
- **Settings > Interpreters.** The interpreters found on this device with
  their versions: on your shell's PATH and in the usual places (Homebrew,
  `/usr/local/bin`, `/usr/bin`), pyenv, nvm and rbenv versions, conda
  environments when conda is installed, and Python virtual environments
  (`.venv`, `venv`) in the Files folder and the folders above it. The scan
  runs in the background and **Rescan** repeats it. It asks the interpreters
  of your system for their version; a virtual environment's version is read
  from its `pyvenv.cfg`, and its interpreter is not started by a scan. You can set the default
  interpreter per language and add interpreters of your own: a name, the
  program (chosen with the file picker), arguments (`{file}` marks where the
  file goes; otherwise it is the last one), environment variables and the
  file extensions it runs. All of this is kept on this
  device, never in your account. Environment values are stored as plain text
  in the app's settings file: do not put a password or a token there unless
  you accept that.
- **Where programs run.** Two settings decide it, for every interpreter,
  under Settings > Interpreters > **Advanced** (a folded section).
  **Run files from**: *The file's folder* (the default) or *The top of the
  Files folder*. It is where a file's program starts, so where relative paths
  like `data.csv` are looked up, for Run file and for the code blocks of a
  Markdown file, in Output and in a terminal alike. **Folder for Document
  code blocks**: a Document (not a file) has no folder of its own, so its
  code blocks run in the Files folder when one is open, otherwise in your
  home folder; **Change...** chooses another folder with the system's folder
  picker and **Use the default** goes back. An interpreter of your own no
  longer has a working directory of its own: one that was stored by an
  earlier version is ignored.
- **The environment.** A program gets your login shell's environment, so the
  PATH is the one your terminal has even when the app was started from the
  Dock or a launcher, plus what the interpreter adds (a virtual environment
  is activated; Python's output is unbuffered so it shows as it is written).
  It never gets the app's own settings or tokens. Set
  `JACARIUM_LOGIN_ENV=off` before starting the app to skip reading the shell
  (the environment the app was started with is used).

### Running code blocks of a Markdown document

A fenced code block of a Markdown document can be run where it stands: a
Document, or a Markdown file of the Files section. It is the same desktop-app
feature: the phone layout shows no Run button, and a browser only on a
self-hosted server that runs code.

- **The button.** A block whose language an interpreter on this device runs
  has a small Run button at its top right: in the editor (on the block's
  opening fence line), in the preview and in a side preview. It shows while
  the pointer is over the block, while the caret is in it, and while the
  block runs, when it is **Stop**. In the editor **Run the code block at the
  caret** (Ctrl+Alt+Enter / ⌥⌘↵) and **Run code block** in the right-click
  menu do the same; in the preview the button is reached with Tab. All of it
  works in zen mode too.
- **Which blocks.** The language is the word after the opening fence:

  | The fence says | It runs with |
  |---|---|
  | `bash` | Bash |
  | `sh`, `shell` | the shell (Bash, else Zsh, else sh) |
  | `zsh` | Zsh |
  | `python`, `py`, `python3` | Python |
  | `js`, `javascript`, `mjs`, `cjs` | Node.js (else Deno, else Bun) |
  | `node` | Node.js |
  | `ts`, `typescript` | Deno or Bun |
  | `deno`, `bun` | that one |
  | `ruby`, `rb` | Ruby |
  | `perl`, `pl` | Perl |
  | `php` | PHP |
  | `go`, `golang` | Go (`go run`) |
  | `powershell`, `pwsh`, `ps1` | PowerShell (`pwsh -File`) |
  | the extension of an interpreter of your own (`lua` for `.lua`) | that interpreter |

  The interpreter is the one a file of that language would get: the default
  per language of Settings > Interpreters, and for a Markdown file a choice
  made for its folder. A block without a language, plain text and data
  (`text`, `output`, `json`, `yaml`...) and a language nothing here runs have
  no button. Nor has a transcript (`console`, `shell-session`): it holds
  prompts, commands and their output, and running "the lines that start with
  `$`" would be a guess; what runs is always a block's exact text. Put the
  command in a `bash` block to run it.
- **What runs.** The block's text exactly as written, saved to a temporary
  file of the app's own (readable by you alone, deleted when the run is over)
  and given to the interpreter as its one argument: the same start as a
  file's run. For a Markdown file it is the block as the editor shows it;
  the file need not be saved.
- **Where the output goes.** The Run panel opens, as for a file: the Output
  tab, or a terminal of the block's own with Run in: Terminal. The run is
  named after the document and the block ("Runbook > block 3 (bash)"), the
  input line, Stop, Run again and Clear work as for a file. Each block has
  one run at a time; several blocks can run after one another, each with its
  own output in the panel's list.
- **Where it runs.** A Markdown file's block where **Run files from** says; a
  Document's block in the **Folder for Document code blocks** (both above).

#### Before a document's code runs

A document can be synchronised, shared and edited by other people, so code
from one is asked about before it runs:

- Nothing runs by itself. A block runs only when you press its button, the
  shortcut or the menu item: never when a document is opened, previewed,
  imported or synchronised.
- **The first run of a document's code asks**: the block's first lines as
  text, the interpreter and the folder. **Run once** runs it and asks again
  next time. **Always for this document** is remembered on this device, never
  in your account. **Cancel** runs nothing.
- Always covers the document's code blocks **as they are now**. A block that
  changes later, and a new one, are asked about again: a document can change
  under you (another device of your account, the cloud, a collaborator, an
  import; for a file another program or a pull), so what is allowed is what
  you saw.
- **A document shared with you, and a document last edited by someone else,
  always ask**, say who (the owner; the people who were in the document when
  the edit arrived, when that is known), and offer no Always. "Last edited by
  someone else" ends when you edit the document yourself.
- The folder is asked about too, once, with the same system dialog as a
  file's first run: the Files folder for a Markdown file, the folder for
  Document code blocks for a Document.
- The button is the app's, not the document's: it is not in an exported HTML
  file or PDF, not in a copy of the preview, and not in what search or an AI
  context reads.

### What running code means

Running a file starts it as a program **with your rights**: it can read,
change and delete everything you can, and use the network. Jacarium does not
sandbox it. Only run files you trust, as you would in a terminal. The
Terminal tab IS a terminal: every command typed there runs the same way.

What Jacarium does to keep this in your hands:

- A program starts only when you ask: the Run button of a file or of a code
  block, their shortcuts and menu items, or a terminal you open. Opening, previewing or saving a file never
  runs anything. Scanning for interpreters asks the ones installed on your
  system for their version and nothing else, and starts nothing that lies in
  the Files folder: a virtual environment there is only read.
- The first run, or the first terminal, in a Files folder asks, with a system
  dialog that names the folder, whether code from it may run. One answer
  covers both; it is remembered for that folder on this device, and Settings
  > Interpreters > **Ask again** forgets it.
- Only the file's interpreter is executed, with the file as one argument. No
  command line is built and no shell reads it, so nothing in a file's name
  (spaces, `;`, `$(...)`) is ever executed. A code block's text is written to
  a temporary file and that file is the argument: the text is never part of
  a command line and never given to `-c`. The program of an interpreter of
  your own is chosen with the system's file picker.
- Only a file inside the Files folder can be run: the same check as every
  other file operation (no `..`, no symbolic link out of the folder).
- A terminal's shell is your login shell, as your system names it; a terminal
  starts in a folder of the Files folder (your home folder when there is no
  Files folder).
- **Stop** ends that run's own processes: the program and what it started.
  Closing a terminal ends its shell and what runs in it. Nothing else is ever
  signalled. Quitting the app with programs still running (a run, or a
  terminal with something running in it) asks first, then stops them; idle
  terminals are closed.
- **Ctrl+C in the terminal the app was started from** (`./run.sh`, or a
  SIGTERM) quits the app. Nobody can answer a question from there, so the
  programs are stopped without asking. Unsaved changes in files are never
  lost to one Ctrl+C: the app asks Save All / Don't Save / Cancel in its
  window and keeps running; a second Ctrl+C while it asks quits without
  saving, and says so in the terminal.

The terminal needs one piece of native code, a pseudo-terminal: Microsoft's
prebuilt node-pty binaries, installed as they are and never compiled here.
[docs/security/native-modules.md](security/native-modules.md) has how that
was checked. On a platform without a prebuilt binary the Terminal tab says
terminals are not available; Run and its Output tab work everywhere.
