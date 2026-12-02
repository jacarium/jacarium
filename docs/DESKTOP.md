# The desktop app

Profiles, the Google Calendar integration and the connection indicator.

## The runtime

The desktop app runs on Electron (`electron` in package.json, pinned by its
lock file); Settings > About > Version shows the Electron, Chromium and
Node.js versions the running app has. Electron supports only its latest
three major versions, so a major that has fallen out of that window gets no
more security fixes: since 3.9.0 the app is built on **Electron 45**
(45.5.0: Chromium 156, Node.js 24.22.3), because 42 left the window when
45.0.0 was released on 2026-10-21. The desktop build stays on Electron's own
Node 24 (no Electron ships Node 26 yet). What that means for the platforms:
macOS 13 (Ventura) or later (Electron 44 dropped macOS 12), 64-bit Windows
and Linux only (Electron 44 dropped Windows 32-bit and Linux armv7l; the
builds here were x64 and arm64 already). A new Electron major is taken once
its release is seven days old, like every other dependency (the security
lane applies when it fixes a published advisory); the spell-checking
dictionaries are re-pinned to the same release's asset
([docs/security/spellcheck-dictionaries.md](security/spellcheck-dictionaries.md)).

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
Settings (⌘,), Toggle Sidebar (⌘B) and zoom. Opening a page by keyboard,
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

The icon in the bottom-right corner of every window shows whether this
client is connected to its **home server** - nothing more, and there is no
setting behind it.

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
