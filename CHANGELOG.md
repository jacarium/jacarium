# Changelog

What changed in each release of Jacarium. The app shows the same notes
under What's New; `npm run release` adds each new version at the top
(see [docs/HOW_TO_RELEASE.md](docs/HOW_TO_RELEASE.md)).

## What's New in v4.16.3

_2026-12-25_

### [DOCUMENTS]

A locked document keeps its editing toolbar, greyed out, with the same Locked notice as a sheet: "Locked: this document is read-only. Unlock it from its menu to edit."

### [SETTINGS]

Settings > Audit is reworked: repeated entries are grouped with a count (hover for the first and last time), with a summary at the top, filters by kind of event, account and time range plus a search, paging instead of an ever-longer Show more, and export of the matching events as CSV or JSON

Settings > Audit marks a sign-in from a new address or a new device, and a revoked device, and shows the device's name; reading the settings with their secrets now shows as needs attention

### [SECURITY]

Container image: ubi9-minimal base 9.9-1797957508 with the shadow-utils update (RHSA-2026:121299, CVE-2026-150246, High), the sqlite update of RHSA-2026:120656 now from the base, and gnutls 3.8.10-10.el9_9 (CVE-2026-127039, CVE-2026-127040, both Low)

Server: a desktop's central sign-in ticket is logged once an hour per account, address and device, so a new address or device is never left out of the log; each linked desktop carries a non-secret device id

Audit: every value written to the audit log is kept to one word on one line, so a crafted value cannot forge a log line

Build scripts install pip and PyInstaller by exact version and sha256 hash, and use npm ci instead of npm install (OpenSSF Scorecard pinned dependencies)

Workflow tools: syft 1.58.0, grype 0.124.0, cosign 3.1.7 and osv-scanner 2.8.0, each with its signed checksums or provenance verified

Go module check: verify-go-module.sh reads the HTTP status instead of curl's exit code, which macOS curl reports as success after a failed request when retrying

### [DEPLOY]

Caddy build: golang.org/x/crypto 0.62.0

### [TESTS]

Tests that clean up container images keep every Jacarium image already on the machine, whatever its registry or tag, and fail if one is lost

### [MISC]

Dependencies updated: playwright-core 1.66.1, lucide-react 1.94.0, PyYAML 6.0.5, google-auth 2.63.7, google-auth-oauthlib 1.6.0, google-genai 3.11.1, openai 3.72.0, anthropic 2.22.0, boto3 1.45.3, Flask-SocketIO 5.7.3


## What's New in v4.16.2

_2026-12-23_

### [DOCUMENTS]

A sheet's tab no longer shows an icon, the same as a document's tab; "&lt;category> · Sheet" under the name says what it is

Code blocks: highlight.js 11.13.0 colours a bash command's options (-la, --color), highlights more of Go (methods with a receiver, min, max, clear, any, comparable), and handles Python f-strings and YAML anchors better

### [SECURITY]

highlight.js 11.13.0 fixes slow highlighting of crafted bash and YAML code (ReDoS)

Central server: log lines with values from a request remove line breaks in the form CodeQL recognises (js/log-injection)

Sheets: a filter's columns and a tab's column widths are built without writing a property named by the file; tests show a sheet with prototype-polluting names (constructor, prototype and the like) is refused

### [MISC]

Dependencies updated: vite 8.4.4 (with rolldown 1.5.0), lucide-react 1.92.0


## What's New in v4.16.1

_2026-12-23_

### [SECURITY]

Container image: sqlite-libs updated (RHSA-2026:120656, CVE-2026-154739, CVE-2026-154740, CVE-2026-154741, CVE-2026-154742)


## What's New in v4.16.0

_2026-12-23_

### [DOCUMENTS]

New: Sheets - spreadsheets beside your documents, in Documents and as .jsheet files in Files: tabs, formulas with the usual functions and references to other tabs, number formats, bold / italic / strikethrough, alignment, borders, Wrap text and line breaks in a cell, a filter with dropdowns, sorting, the fill handle with Fill down / Fill right, copy, cut and paste, and a phone layout

Sheets rows and columns: insert, delete, clear, hide and show from the row number's or column letter's menu; merge and unmerge cells (Merge all, Merge rows, Merge columns); freeze a row and a column so they stay in view while scrolling; double-click the border between two column letters to fit the column to its content

Sheets formulas: suggestions while you type (=SU offers SUM and SUMIF) with the function's syntax and the current argument in bold; click a cell, also on another tab, to insert its reference; missing closing brackets are added when you press Enter; a range where one value is expected, too many or too few arguments and unknown function names are underlined while you type

Sheets charts: a Charts panel beside the grid (under it on a phone) whose charts are saved with the sheet and update as the cells change - bars, lines or pie, a name and X / Y axis labels for each, Download PNG, and rows added below the data included

Large sheets work like large documents: a sheet is limited only by where it is kept (about 1,000,000 rows of five columns in the Local Database, 32 MB as a file in Files, at most 2,097,152 rows a tab), and one larger than 16 MB stays on this device instead of syncing to the home server

Sheets import CSV and export CSV (one tab) and XLSX (the whole sheet); the ZIP, JSON, Base64 and PDF exports, Find in Files and the AI context include them

Sharing a sheet with the team sends the whole sheet on each save; there is no live co-editing of sheets yet. Sharing sheets needs the home server updated to this release

Files: the status bar says how a large file is saved - Auto save (3 s), Auto save on tab change or ⌘S, or Auto save off (large file) – press ⌘S to save - and the size settings are in lines/rows

A save the Local Database refuses because the item is too large (about 127 MB) is now reported as Save Failed and tried again, instead of being counted as saved

### [UI]

Sidebars and side panels open and close with the same motion as the Run panel; Settings > Accessibility > Reduce motion makes it instant

Pages opened in their own window (Tools, Diagnostics, AI Chat, Calendars, Kanban, Workflow, Tasks) now follow Reduce motion and the other Accessibility settings, and pick up a change made in the main window straight away

### [DEPLOY]

Files and the code runner as a pod file for podman kube play (deploy/jacarium.kube.files-run.yaml), described in docs/SELF_HOSTING.md

jacarium-server recognises a pod started by podman kube play and updates it through its pod file (--kube); a pod file that a systemd unit plays is updated by restarting the unit

New guide for moving a deployment that root runs to rootless podman: deploy/MIGRATE-ROOTLESS.md

### [DIAGNOSTICS]

must-gather certificates: with cryptography 51.0.1, a certificate whose subject holds a non-ASCII IA5String can no longer be read and is shown as no certificate; DSA keys are still named

### [SECURITY]

Electron 45.8.2: fixes CVE-2026-143945 in V8's JSON parser (Chromium 156.0.8078.159)

Container image: ubi9-minimal base 9.9-1797496055 with the glibc (RHSA-2026:115930) and libxml2 (RHSA-2026:117416) updates

CI: github/codeql-action 4.39.7 (GHSA-r4rr-x8p7-qv2x)

VEX: plist (GHSA-rwwr-mcmf-whxp) and Pillow (GHSA-rr9w-vmjp-9cg9, ImageMath) are declared not affected, each with a check that keeps it true

### [MISC]

RAG: fastembed 0.10.0 - indexing needs far less memory and time (864 chunks: 520 MiB in 6.5 s instead of 7.5 GB in 50 s) with the same search results; existing indexes keep working

Dependencies updated: vite 8.4.3, lucide-react 1.91.0, marked 18.4.2, eslint 10.17.0 with @eslint/js 10.0.1, prettier 3.10.3, asn1js 4.1.0 and pkijs 4.0.1, concurrently 10.1.0, wait-on 9.5.1, @lydell/node-pty 1.2.0-beta.19; openai 3.69.1, anthropic 2.21.0, boto3 1.45.0, python-socketio 5.20.0, google-auth 2.63.6, python-dateutil 4.0.0, huggingface-hub 2.7.0; Caddy built with klauspost/compress 1.21.0


## What's New in v4.15.1

_2026-12-20_

### [SECURITY]

Node.js 26.15.1 in the server image: fixes CVE-2026-143945 (Critical), memory corruption in JSON.parse() on malformed input that the central server could receive before sign-in

Central server: an unexpected error is answered with a short sentence and an error id; the details go to the server log only

Log Viewer: the From / To time is checked in linear time (a crafted value could make it slow)

### [MISC]

Settings > About > Verify this release opens the verification steps, now in SECURITY.md

Shorter README; the details are in the docs (new docs/ACCESSIBILITY.md, Downloads and Installing on Linux in docs/DESKTOP.md)

Python packages updated: anthropic 2.20.0, google-genai 3.9.0, selenium 4.55.0, google-auth 2.63.5, google-api-python-client 2.204.1, boto3 1.44.23

Building from source: rebuild.sh always builds on the host; the old Linux builder container is gone (--no-container is still accepted)


## What's New in v4.15.0

_2026-12-18_

### [DIAGNOSTICS]

Histogram: clicking a bar now also filters Messages and Busiest sources to that bar - each message and source counted inside it, with the bar's errors, warnings, info and other - so neighbouring bars can be compared by clicking one after the other

sosreport Processes: sort by Threads; ps listings without thread lines take each process's thread count from the thread-level ps capture

### [SECURITY]

Electron 45.7.0 (Chromium security fixes)

Container image: ubi9-minimal base 9.9-1797315903, which carries the gnupg2 update of RHSA-2026:113965

Caddy built with chi 5.5.0 (GO-2026-6824, CVE-2026-118681), x/net 0.65.0, x/crypto 0.61.0, go-jose 4.1.9, klauspost/compress 1.20.5 and OpenTelemetry 1.48.0

### [MISC]

Dependencies updated: vite 8.4.2, marked 18.4.1, js-yaml 5.6.0, lucide-react 1.89.0, playwright-core 1.66.0; openai 3.66.0, anthropic 2.19.0, google-genai 3.8.0, boto3 1.44.22; pip 26.3.1; Python 3.14.11 for the installers


## What's New in v4.14.2

_2026-12-18_

### [DIAGNOSTICS]

Log Viewer and Histogram: messages such as Limit Reached open over the whole window, centred, instead of far down a long log

Histogram: clicking a bar names its period (the day, or the date and time), a bar with no anomaly says so, and bars start on round times

must-gather Pods per Node: a large cluster's nodes scroll inside the chart, every node name readable

### [SECURITY]

Container image: gnupg2 updated (RHSA-2026:113965, CVE-2026-105712)

Caddy's go-jose v3 GO-2026-6813 recorded as not affected (the code is never used by Jacarium's Caddy configuration)


## What's New in v4.14.1

_2026-12-17_

### [DIAGNOSTICS]

Log Viewer: From and To times beside the Date Range (hh:mm or hh:mm:ss) read just part of a day, for the viewer and the histogram

Log Viewer: Load Logs over a very large log no longer greys out or freezes the viewer; a load stops at 1,000,000 entries and says so (Limit Reached)

Log Viewer: To is honoured for logs whose lines are not in time order

Log Viewer: a log's parser is chosen by its path inside the report, not by the folder the report sits in

Security: Open logs on a row with a time opens the log at that moment, filtered to the event

### [SECURITY]

semver updated to fixed versions (GHSA-rfgr-cjwv-66j6)


## What's New in v4.14.0

_2026-12-16_

### [DIAGNOSTICS]

SOS Package Changes: a transaction's command line shows exactly what the history file holds; the cut marker and the dnf history info fill-in are gone

Diagnostics reads stay inside the chosen report: a link in a report that points outside it is not followed

SOS Network Configuration no longer fails on a report without NetworkManager data

### [SECURITY]

Central server: one malformed message from a client no longer stops the server; client IDs are checked and client values are cleaned before they are logged

A crafted sosreport can no longer hang or exhaust the DPDK parser (CPU masks and CPU lists); slow text patterns in AI chat, document indexing and workflow variables are replaced

Unexpected backend errors answer with a short message and an error id; the details go to the backend log

Jira proxy answers JSON or plain text only, with nosniff

Diagnostics pages take messages from the app window only, and chart options ignore prototype keys

CodeQL scans the app's code with its configuration in the repository; COPR installs its tools by checksum

### [UI]

Tools and AI Chat: the search sits in its own band like the Workflows Node Library, with a clear button and Escape

Theme editor: typing straight after opening keeps the text


## What's New in v4.13.0

_2026-12-15_

### [DIAGNOSTICS]

Log Viewer search operators: words separated by a space must all match; OR, | or a comma matches either; -word or NOT excludes; "quotes" match an exact phrase; parentheses group

The ? button next to the Log Viewer search shows examples. An invalid search says why under the field

Log Viewer search matches the timestamp too (Oct 20 15:46, Oct 5, 2026-10-20), also when loading logs, and highlights matches in every column

Filter out is replaced by -word or -"phrase" in the search

SOS System > Command Line: every command the logs recorded (sudo, su, pkexec, cron, audit, systemd-run) with search, Source, User, As and Date filters, pages and Open logs. Passwords and tokens in command lines show as &lt;redacted>

SOS Package Changes: Transactions show the whole command line where the report has dnf history info; a line cut by dnf history is marked

Command Line and Transactions: cleaner headers with space above the filters


## What's New in v4.12.0

_2026-12-14_

### [DIAGNOSTICS]

SOS Security: a Logs column in a check's details. Open logs opens the log in the Log Viewer, filtered by the address, account, program or service the row names

Web access log rows link only the logs that client appears in

Nested tables in SOS and MG details: search and filters over 10 rows, pages over 25

Nested tables scroll sideways when too wide, and long paths are no longer cut off (e.g. nmcli as collected)

SOS Package Changes: Transactions has search, Action, User and Date filters, pages and sorting

### [DOCUMENTS]

The sidebar and the right-hand panels can be widened up to 900 px. The editor always keeps at least 480 px

Long names are shortened in the middle, so the end and the file extension stay visible. Settings > Editor turns it off

The sidebar handle works from the keyboard. Double-click fits the longest name

Preview and side preview show the current section line, like the editor. Settings > Editor > Show current section

### [MISC]

chart.js 4.6.3, lucide-react 1.88.0, js-yaml 5.5.1 and other npm updates past seven days

AI SDKs: openai 3.65.0, anthropic 2.17.0, google-genai 3.7.0

Default Claude model: Sonnet 5.5 (claude-sonnet-5-5; on Bedrock global.anthropic.claude-sonnet-5-5). A model chosen in Settings stays


## What's New in v4.11.0

_2026-12-13_

### [DIAGNOSTICS]

MG Security: a new category with checks on eight pages, plus RBAC and Node Configuration pages. The Audit page gets a Security section with preset filters

MG: R1 lists the platform's own cluster-admins at Info level, including leftovers in openshift-* namespaces

MG Workloads: SCC, a table of every SecurityContextConstraints and its settings

MG Cluster: Control Plane, with etcd members, leader, database size against quota and log warnings, and the revisions and pods of kube-apiserver, kube-controller-manager and kube-scheduler

SOS Security: a new category with 79 checks on eight pages: SSH, Logins, Processes & Persistence, Scheduled Jobs, SELinux & Audit, Firewall, Web Server TLS and Web Access Logs

SOS Security checks include crypto-miner signs, post-quantum SSH key exchange, SHA-1 signatures, audit.log activity and password brute force

SOS Security links open the log the check read, searched for the matching term. The Log Viewer now lists the secure, mail and web access logs

SOS Network: Connections, with charts

SOS System: Scheduled Jobs, Package Changes, and Subscription & Repos. Kernel: Kdump. Disk: Multipath

File paths of the new SOS and MG pages were checked against the sos, must-gather and oc source code

MG Log Viewer and Log Collection list rotated container logs

Processes: a click on a chart bar shows only that process, not its children

Security: Tracked Issues, for MG and SOS. A short, hand-picked list of public CVEs and bulletins, each marked Affected, Mitigated, Not affected or Can't tell from the report. The first entries are CVE-2026-130877 (External Secrets Operator), glibc and openssl

### [DOCUMENTS]

Links to Files: /file and [[file:...]] from Documents and Files, and /link in Files

### [SETTINGS]

Shorter, plainer texts in Settings and across the app

### [SECURITY]

Server image: ubi9-minimal 9.9-1796881798 (glibc RHSA-2026:110819, openssl RHSA-2026:111466, rpm RHSA-2026:111400, libzstd RHSA-2026:109348, glib2 RHSA-2026:109517)

Node.js 26.15.0 (17 CVEs, four High). Go 1.27.5 and golang.org/x/net 0.64.0 for the Caddy build

### [MISC]

AI SDKs: openai 3.60.0, anthropic 2.14.0, google-genai 3.6.1. Other npm and Python updates past seven days


## What's New in v4.10.0

_2026-12-08_

### [DIAGNOSTICS]

Must-gather Workloads: ClusterServiceVersion and Subscription pages, with the same table and detail view as Pod and Deployment. A failed install, a pending upgrade or a Subscription waiting for approval is flagged, and the copies OLM makes of an operator in each namespace can be hidden

Must-gather Workloads: InstallPlan, CatalogSource and OperatorGroup pages, flagging a failed InstallPlan or one waiting for manual approval, a CatalogSource whose connection is not ready, more than one OperatorGroup in a namespace, and a Subscription whose catalog or install plan is missing

Must-gather Workloads: Job, CronJob and PersistentVolumeClaim pages, flagging failed Jobs, suspended CronJobs and CronJobs that missed their schedule, and claims that are Pending, Lost or name a storage class that does not exist

Must-gather Network: Service, Route and Ingress pages. A Service whose selector matches no pod or that has no ready endpoints, a Route or Ingress pointing at a Service that does not exist, a Route that was not admitted and a Route certificate that has expired or expires soon are flagged; a Route's private key is never shown

Must-gather Storage: a new group with PersistentVolume and StorageClass pages, flagging Released or Failed volumes, and no default storage class or more than one

### [SECURITY]

Server image: libzstd 1.5.5-1.el9_9.1 from Red Hat (RHSA-2026:109348), fixing CVE-2026-124851

### [MISC]

Node.js 26.14.0 for the UI build and the central server


## What's New in v4.9.0

_2026-12-07_

### [DOCUMENTS]

Files on Linux follows outside changes again when the system's file watch limit is used up by another program, such as an editor: Files then checks the folder every few seconds, and goes back to watching by itself once watches are free again. Files on Linux now watches only the folders it shows, never .git or node_modules, so it uses a handful of watches instead of thousands

The status bar says File watch limit reached while that lasts; a click shows the limit, how many watches are in use, which program holds most of them, and how to raise the limit

Files on the desktop: Trash in the Files menu opens the system's Trash, in Finder, the file manager or the Recycle Bin

### [DIAGNOSTICS]

Sosreport System, Open Files: a File watchers (inotify) view with status cards for the watches in use against the report's own max_user_watches, the watchers per user and per process against max_user_instances, the inotify limits and where they are set, and the log messages of a limit that was hit

Must-gather Config Map and Secret: the Used by rows are as tall as their content again, with each use on its own line

### [MISC]

Icons: lucide-react 1.83.0


## What's New in v4.8.0

_2026-12-06_

### [DEPLOY]

Terminal and Run output on a self-hosted server behind a reverse proxy: the live connection is no longer refused when the proxy replaces the Host header (the names the server was deployed under count as its own), and the browser falls back to a slower connection when the live one cannot open. When nothing gets through, the Run panel says so, with a link to the guide

jacarium-server files storage: put Files on a disk of its own (--path) or a fixed-size disk image (--size), so Files can never fill the disk the system and the database live on. If that disk is missing, the runner does not start; moving existing files is a separate, verified step (--migrate) that keeps the old volume

The runner state in the Run panel is the control: click Running for Terminate or Restart, click Stopped for Start. Both Terminate and Restart ask first when programs or terminals are running

Your own domain behind your own reverse proxy: jacarium-server install --public-url, or jacarium-server config --public-url on an existing install; deploys pass the public address to the app, so live connections work for any domain

jacarium-server adopt keeps the volume options of the website quick start on SELinux hosts; the self-hosting guide has a new section, Updating from a version before 4.8.0, tested from the published 4.6.0 image

The self-hosting guide explains how to trust a reverse proxy's own certificate on macOS, Windows, Linux and iOS

### [DIAGNOSTICS]

Sosreport System, Open Files: the lsof listing per file and per process, with search, filters, sorting on every column, charts by type, top processes and user, deleted files still holding disk space, and processes near their open-file limit. Large listings are read once and paged from the server

Sosreport Memory Accounting: Hugepages Reserved and Hugepages Used in the Total Memory Usage chart, for every page size, shown as part of Used, with the pools per size below the chart

DPDK: the Instances table fits its box, vCPU Pinning is one short line with the full mapping on hover and in the details, memory is shown in GiB with KiB on hover, every column sorts, and columns without a value in any row are hidden with a note. Instance details written with the older nova metadata version and instances pinned to a CPU range are read again; the OVS NUMA column shows its value

Wide tables in Diagnostics always show their scrollbar on macOS

### [DOCUMENTS]

Files hides hidden files and folders by default, names starting with a dot and the folders an explorer hides such as .git and node_modules; Show hidden files in the Files menu shows all of them, except SSH keys, stored Git credentials and the server Trash folder. Find in Files never searches .git or node_modules

Files on a server has a Trash: the Files menu shows how many items and how much space, and the Trash view lists what was deleted, where from and when, with Restore, Delete permanently and Empty Trash

Files on a server shows your own usage and the free space on the server at the bottom of the Files menu


## What's New in v4.7.0

_2026-12-06_

### [DEPLOY]

Files and running code on a self-hosted server: the Files sidebar, the Run panel, the terminal and the Run buttons on code blocks now also work in the browser. Off by default; an administrator turns it on, and then every signed-in user gets their own folder

Everything users run goes to a separate runner container that sees only the Files volume, never the app's data or keys. Each user runs as their own account in it, so users cannot reach each other's files. It runs with the runner's rights and network and is not sandboxed

The Run panel shows the runner's state for you, Running, Stopped or Unavailable, with Start, Stop and Restart for your own session. Closing the browser stops nothing; signing out of your last browser does, and long idle terminals and sessions end on their own

Interpreters are found in the runner itself; bash, sh, Python 3.14 and git are there, with pip through a venv in your own folder

jacarium-server, one command on the server: install, update with automatic rollback, backup, restore, files on or off, files import and export, users (list, reset password, disable, enable, delete), doctor and uninstall, on podman or Docker. It also adopts an existing installation instead of installing a second copy

deploy-to-host.sh: --files-run on installs the runner (podman or Docker) and is remembered; deploys and tests now remove only images they made themselves

### [DOCUMENTS]

Move to Category for several selected items now uses the same submenu as for one item, with search and Create New, on every page; the old dialogs are gone, and a long category list scrolls inside the menu

Multi-select in Workflows, Kanban and the Tasks lists works like Documents: Cmd or Ctrl-click, Shift-click, Cmd or Ctrl+A, long press on a phone, and a right-click menu for the selection. The N selected line in the status bar shows on every page, and the Select multiple header buttons are gone

Clicking the empty area under the Files tree selects the top level without changing its colour

In a browser, Files says what is true: turned off on this server, with the command an administrator runs to turn it on

### [DIAGNOSTICS]

Must-gather Audit log: pages with First, Previous, Page N of M, Next and Last and a rows-per-page choice, instead of Load older; pages are read from the server, so huge logs stay bounded. The sort marker no longer spins while sorting

Config Map and Secret details show Used by: the workloads and pods that read them and how, linked both ways; workload details get a Volumes section. Secret values never appear there

A click on a report without log files no longer raises an error

### [DESKTOP]

Help, Give Feedback opens the GitHub issues page; Check for Updates always answers, with the result, the latest version or the reason it could not check

### [SECURITY]

minimatch 11.0.10; documented not-affected decisions for the build-only tar and glob advisories. The shipped app has no known npm advisories

git-core in the container image for the runner, without perl

### [UI]

Updated dependencies: lucide-react 1.82 (some icons redrawn), js-yaml 5.5, he 2.0, @vitejs/plugin-react 6.3, mermaid 12.4 and eslint 10.16. YAML output in the JSON to YAML tool and the Diagnostics YAML view now leaves strings starting with a dash unquoted


## What's New in v4.6.0

_2026-12-04_

### [DOCUMENTS]

Files: a folder on your computer beside Documents and Templates in the sidebar (desktop app only, not synced). Every file is listed, IDE-style, with type icons, nested folders, multi-select and bulk actions in the right-click menu

Text files open in a code mode with syntax highlighting for 143 languages, completion and a language picker; images, PDFs and audio open in their own viewers

Auto save for files in Settings, Editor (after a delay, on focus change, on window change or off, also by file size); an M on the tab marks a file with unsaved changes or one changed outside the app, and every file tab keeps its own unsaved text

Find in Files searches Everywhere, all Documents or a category, or all Files or a top-level folder

Run code blocks: a Run button on bash, sh, zsh, python, JavaScript, TypeScript, ruby, perl, php, go and PowerShell blocks in Documents and Markdown files. The first run asks, showing the code, the interpreter and the folder; documents shared with you always ask. Desktop app only

### [DESKTOP]

Run panel under the editor: run a file with its interpreter and see the output, or open an integrated terminal. Settings, Interpreters picks the interpreter per file type and per folder, and where files run from

Programs run with your own rights and are not sandboxed; each Files folder asks once before anything in it runs

Ctrl+C in the terminal the app was started from quits it again

### [UI]

One status bar for the whole app, under each page: cursor position, language, encoding, sync and the other indicators now live there instead of in a corner

Zen mode keeps the status bar and the Run panel; a Zen item in the status bar leaves zen mode

The Santa hat is gone from the logo

### [DIAGNOSTICS]

Must-gather: Config Map and Secret pages under Workloads, with search and filters and a detail with the keys, events and the JSON viewer. Password-like values in config maps and every secret value stay masked until you choose Reveal; values must-gather did not collect are named as such

Pod and Deployment details link to the config maps and secrets they use

A click on the Namespace or Name text of a Pod Disruption Budget row now opens its detail

### [SECURITY]

Base image ubi9-minimal 9.9 with the json-glib and libmodulemd security fixes

Electron 45.6.1 (Chromium 156) and the Python packages updated, gunicorn 27 and cryptography 50 among them; pip 26.3 in the image

### [DEPLOY]

Updated dependencies: vite 8.4.0, CodeMirror packages, @lezer/markdown, pkijs, react-colorful and the CodeQL workflow action. The editor view stays on 6.43.15, because 6.44 can delete a line break in long files


## What's New in v4.5.4

_2026-12-02_

### [SECURITY]

DOMPurify 3.5.0, which cleans the HTML of every document preview, with its latest sanitizer hardening

LanceDB 0.41.0 for the AI document index: it no longer trusts embedding settings stored in a table by default; Jacarium's index never stores them, so existing indexes open as before

The documented not affected decisions for the build tools are now also published in the form OpenSSF Scorecard and OSV-Scanner read, generated from the same decisions and kept in sync by a test

### [DEPLOY]

Updated dependencies: marked 18.3.0, boto3 1.44.3, flask-socketio 5.7.2 with python-socketio 5.18.1, google-auth 2.62.2, selenium 4.52.0, certifi, lib0 for the central server, the Go build image, and the CodeQL and Scorecard workflow actions


## What's New in v4.5.3

_2026-12-02_

### [DOCUMENTS]

Preview a document beside its editor: right-click a document tab and choose Preview in Right Pane (or Left Pane). The preview follows your typing and your scrolling; the toolbar Preview button is unchanged

Much faster live preview for long documents: only the part you changed is redrawn, updates keep up while you type, scrolling follows smoothly inside long blocks, and documents with [[toc]], headers and footers are fast too

Very large documents, up to about two million lines, stay usable: the preview draws only what is on screen, reads the document in the background so opening never freezes the app, and copy, select all, Find and text size work across the whole document

Mermaid diagrams no longer flicker while you type; a diagram you are editing keeps its last drawing until the new one is ready

A thin line under the toolbar shows the section you are in (its heading path); click a heading to jump to it. It can be switched off in Settings, Editor

PDF export of long documents no longer freezes the app and shows its progress

Text you have just typed is no longer replaced when the document list refreshes or when an update arrives from another device

Pages that wrap everything in html and body tags no longer slow typing down

### [SETTINGS]

The theme editor is now a panel beside the app: theme selection, colours and text sizes in one place, changes shown live on the real app, a sample dialog, and Save as new theme in its footer. Settings, Theme opens it

Two text sizes: Interface (menus, tabs, buttons) and Documents (editor and preview), in Accessibility and in the theme editor. Your current size carries over unchanged

Settings, Performance has a new Documents and preview section: Responsive, Balanced and Battery saver presets, switches for the live side preview and the background reader, and advanced limits with Reset to defaults. They are kept per device

### [UI]

Code blocks show no lines between their rows on iPhone, also while typing or zoomed

Renaming an item in any sidebar lets you select its text by dragging; the row no longer starts to move

### [DIAGNOSTICS]

The sosreport Log Viewer lists the pod logs under var/log/pods by namespace, pod, container and file, including rotated and compressed files, each once, with split container log lines joined

### [SYNC]

A document larger than the home server accepts (16 MB) is kept on the device and marked as too large in the sync status, instead of blocking sync and being sent again and again; all other documents keep syncing

### [DESKTOP]

Electron 45.5.0 (Chromium 156.0.8078.109)

The macOS app is now signed as a whole, so a download is no longer reported as damaged: macOS asks once, open it from System Settings, Privacy and Security, Open Anyway

### [SECURITY]

Container base image ubi9-minimal 9.9-1796072640 with the fixed sqlite (RHSA-2026:104830)

json-glib in the container image is updated to Red Hat's fixed build (CVE-2026-120194)

ws 8.23.0 and engine.io 6.6.13 for the server and sync connections, and minimatch, cross-spawn 7.1.2 and tar 7.5.24 in the build tools

The remaining tar advisories affect only the build tools, never the app; each is documented in the VEX and an automated check keeps confirming the build does not reach them

### [TESTS]

New tests for the side preview, long and huge documents (including the packaged app), the theme editor, text sizes, performance settings, the Log Viewer pod logs, oversized sync records and the macOS signature


## What's New in v4.5.2

_2026-11-25_

### [DOCUMENTS]

In the document editor, hovering Search In on the right-click menu no longer moves the whole menu up the window when it was opened low in a document: the menu stays where it opened and only the Search In list places itself beside it, opening to the left or moving up when there is no room, and scrolling when it is long

### [TESTS]

New tests in Chromium, WebKit and the desktop app open the menu near the bottom and the top of the editor, in a wide and a narrow window, and check that the menu does not move, that the list stays on screen and that the pointer can reach its last row


## What's New in v4.5.1

_2026-11-23_

### [DOCUMENTS]

In a browser (the home server), Shift + right-click in the document editor now opens the browser's own menu with its spelling suggestions for the word under the pointer; a plain right-click still opens the Jacarium menu, which says so when spellcheck is on. Shift + left-click, Shift + drag and Shift + arrows select as before, and a Shift + right-click inside a selection keeps it. The desktop app is unchanged: it shows the suggestions in its own menu

In a browser, opening the editor menu no longer reads the clipboard, so Safari no longer shows its own Paste bubble on right-click; Paste reads the clipboard only when chosen

### [TESTS]

The editor menu tests run in Chromium and WebKit and cover the spelling hint, the Shift + right-click path and that Shift selection keeps working


## What's New in v4.5.0

_2026-11-23_

### [SECURITY]

Self-hosted servers can now sign accounts in through your own identity provider (OpenID Connect single sign-on, requested in #46). It is opt-in and off by default: without the JACARIUM_OIDC_* settings the server works exactly as before. Accounts are matched by issuer and subject, access can be limited by group, email domain or a required claim, admin rights can follow an IdP group, and the accounts database is backed up before its one-time upgrade. See SELF_HOSTING.md

krb5-libs, rpm and curl in the container image are updated to the fixed Red Hat builds now served by the UBI repositories; the earlier krb5 and rpm findings are marked fixed in the VEX

Node.js 26.13.1 (the build and the container image) and Electron 45.3.3 (the desktop app), plus the pending dependency updates (npm packages, boto3, flask-socketio, lancedb 0.40.0, codeql-action, setup-python)

go-jose v3 (GHSA-4w3g-jfj2-cw2q, GHSA-mgcc-cww5-fp2q, GHSA-vvm8-gf78-28g4) in the web server and CVE-2026-119170 in the Python bundled with the desktop installers: Jacarium does not use the affected code, documented in the VEX

### [DESKTOP]

The desktop app no longer opens the macOS keychain a few seconds after start: it asks only when something is actually kept there (a linked home server). A keychain prompt at that moment could freeze the app until it was answered

### [TESTS]

Desktop app tests never use the real keychain, every step against a launched app has a time limit (a hang fails in seconds instead of stalling the run), and a closed app leaves no background process behind


## What's New in v4.4.4

_2026-11-16_

### [UI]

Right-clicking a tab near the right edge of a long tab bar no longer blanks the app on a 100% display (common on Linux and external monitors): the tab menu kept re-measuring itself by a fraction of a pixel at the default 90% zoom and never settled. The tab menus, the template menu, the floating editor settings menu and the rail More menu now use the shared menu placement, which cannot loop

### [SECURITY]

Caddy, the web server in the container image, is built with golang.org/x/crypto v0.59.0 (GO-2026-5932) and OpenTelemetry 1.47.0 (GHSA-q7gw-24fr-5p69, CVE-2026-128085); neither affected Jacarium (no OpenPGP use, tracing not enabled), and the findings are gone

krb5-libs and rpm in the base image: Red Hat has published fixes (RHSA-2026:99715, RHSA-2026:99593) that the UBI repositories do not serve yet; the image runs no Kerberos server or admin tools and has no rpmbuild, so Jacarium is not affected, documented in the VEX, and the packages update as soon as the fixes are served


## What's New in v4.4.3

_2026-11-13_

### [SECURITY]

soupsieve 4.0.1, the CSS selector engine Beautiful Soup uses (GHSA-mmhr-3c5m-f64f, CVE-2026-126190; GHSA-4j63-6c4x-wfg4, CVE-2026-126192): selectors of certain shapes could take very long on crafted HTML; Jacarium only ever runs simple fixed selectors on fetched pages, so it was not affected, and the update removes the finding

### [MISC]

4.4.3 replaces 4.4.2, which was never published: it carries everything listed for 4.4.2 - the RHEL 9.9 base image, Caddy built with Go 1.27.4, mount and umount without setuid, one window per profile, the busy-database message and the error boundaries


## What's New in v4.4.2

_2026-11-13_

### [SECURITY]

Container image on the Red Hat UBI 9.9 minimal base (9.9-1794467051), which carries glibc 2.34-290, util-linux 2.37.4-28.el9_9.1 (CVE-2026-53613, CVE-2026-13595, CVE-2026-53615) and the libgcc and libstdc++ fixes; no remaining finding in the image has a fix available

Caddy, the image web server, is built with Go 1.27.4: an HTTP/1 request with a size limit could crash the server (GO-2026-6859, CVE-2026-97054)

mount and umount are no longer setuid in the container image; nothing in Jacarium mounts anything

### [DESKTOP]

Opening Jacarium again with a profile that is already open brings its window to the front instead of starting a second copy that froze on the shared data; different profiles still run side by side

A database that is busy answers within a few seconds with a clear message instead of making the app wait forever

Profiles: picking a free port near the top of the range no longer crashes the start

### [UI]

If a page, menu or dialog ever fails while drawing, it shows a short message with the error and Reload this view instead of leaving the whole window blank; the rest of the app keeps working and the error is kept in the notifications


## What's New in v4.4.1

_2026-11-12_

### [SECURITY]

Container image: glibc 2.34-290.el9_9 (RHSA-2026:98512), which carries the fixes of RHSA-2026:95618 - the UBI repositories moved to RHEL 9.9 and no longer serve the 2.34-284 build 4.4.0 was vetted with

### [DEPLOY]

Container build: the one package raised past the base image is now pinned to its exact build, so a repository change can no longer break the image build (it failed for 4.4.0) or pull in an unvetted newer package; 4.4.1 replaces the 4.4.0 image, which was never published


## What's New in v4.4.0

_2026-11-12_

### [SETTINGS]

Settings > Accessibility: reading aids for the whole app, saved on this device only, never changing documents, exports, sync or what others see - with ready-made profiles at the top: Comfortable reading, Dyslexia friendly, Low vision, Focus, Red-weak, Green-weak, Blue-weak and Calm; change anything afterwards and it shows Custom (based on the profile)

Text: a Text size slider from 90 to 200 % for reading text, with Scale the interface too for buttons, menus, tabs, the rail and icons; reading fonts Atkinson Hyperlegible, Lexend and OpenDyslexic, and Atkinson Hyperlegible Mono for code; line height, letter, word and paragraph spacing, line width up to 120 characters and text alignment, applied everywhere including the Diagnostics reports, dialogs and toasts, while code and logs stay monospaced

Colour and contrast: high contrast (7:1 text), colour-blind safe palettes for red-weak, green-weak and blue-weak vision that recolour the accent, status, charts, syntax, notes and even collaborator, calendar and Kanban colours (shown to you only), reduced saturation and greyscale

Reading ruler: a one, three or five line band that follows your pointer or cursor everywhere - documents, sidebars, the rail, menus, dialogs, text fields, charts and inside the Diagnostics reports - in Highlight or Mask mode, where everything but the band is dimmed

Reduce motion (Follow system, On or Off), hide images in documents and chat, and highlighted links; every option can be bound to a key in Settings > Shortcuts > Reading

### [UI]

Zen mode on every page (shift-command-E): the rail, the page sidebar and the panels step aside; a Sidebar tab on the left edge and a Navigation tab on the right (every page and the AI Chat, Quick Notes, Team Chat and Notifications panels) open with a click or with option-command-[ and option-command-], Esc closes, and leaving zen puts the layout back exactly as it was; the column width follows Line width

Menus and dropdowns always stay inside the window: they open upwards or to the left near an edge and scroll when there is no room - the spelling menu near the bottom of a document shows Add to dictionary again

Sidebars open and close instantly; the rail moves pages that do not fit into its More menu at full size; a slider replaces the text size buttons

UI Scale left Settings > Theme (the window zoom stays on command-plus and command-minus); every dialog is announced to screen readers as a dialog, and Cancel in confirmations is readable under high contrast

### [DESKTOP]

Electron 45.2.3, with the upstream Chromium, V8 and media library security backports

### [MISC]

README: a new Accessibility section with screenshots, regenerated from demo data with npm run screenshots:accessibility

Under the hood: the colours of the whole app now come from the theme roles (no hard-coded colour left), font sizes scale from the root size, and the tests check both


## What's New in v4.3.1

_2026-11-09_

### [SECURITY]

Container image: the Red Hat UBI 9 minimal base moves to 9.8-1793578971 (2026-11-02), which ships the xz-libs and curl fixes itself and a newer krb5-libs; the glibc fix (RHSA-2026:95618) is still applied on top

### [DEPLOY]

Container build: the extra xz-libs and curl upgrades are gone now that the base carries them, so the image builds from fewer changes to the base


## What's New in v4.3.0

_2026-11-08_

### [DOCUMENTS]

LaTeX in documents: a fenced code block marked latex is rendered as typeset maths (KaTeX), in the preview and in the PDF export

Each document remembers where you were: switching tabs, coming back from another document in Preview, or closing and reopening it returns you to the same place

Editor: code blocks show their tinted background straight away after switching from Preview to Editor, not only once they are scrolled out of view and back

### [AI]

Quick AI streams its answer, with Cancel, and waits as long as a reasoning model keeps working instead of stopping after 30 seconds with a timeout error

Replies follow Settings > AI Providers > Default Max Tokens everywhere (4,096 by default, up from 2,000), and a reply cut off at the limit says so and offers Continue

### [DIAGNOSTICS]

Histogram and Audit over several days: the time axis spans the whole range, with the date at each midnight, instead of one day from 00:00 to 24:00

### [SECURITY]

Container image: glibc 2.34-284.el9_8.4 (RHSA-2026:95618: CVE-2026-8674, CVE-2026-86805, CVE-2026-89092, CVE-2026-95818)

oauthlib 4.0.1 (GHSA-3jp2-3mrg-2vxc, CVE-2026-49272): Jacarium never ran the affected code, and the update removes the finding

### [UI]

The unread dot next to the bell follows the colour scheme: every built-in, palette, Crazy and custom theme gives it its own colour, always readable on the rail

About > View all licences lists Python, the Python packages each build ships and the PyInstaller bootloader; Credits names Python too

### [MISC]

Removed unused code (the old OpenShiftMasthead and OpenShiftSidebar components)

Release script: no crash after writing the VEX document


## What's New in v4.2.0

_2026-11-07_

### [SETTINGS]

Custom themes in Settings > Theme: a gallery of schemes you switch with one click - Built-in, Palettes (Nord, Dracula, Solarized, Gruvbox, One Dark, Tokyo Night, Catppuccin, GitHub) and Crazy (Synthwave 84, Aurora Borealis, Lava Lamp, Deep Ocean, Cotton Candy, Toxic Neon) - and Customize below it: the colour picker, solid, linear or radial gradient rails, the logo's arch, blossom and centre colours, and a contrast warning when text would be hard to read

Themes travel: Export JSON (copy or download) and Import JSON (paste or file, with a dry run) for single themes, and your custom themes are part of the database export and import (the preview lists N custom themes)

Settings > Performance: how many CPU cores the log analysis and the Log Viewer use - Auto, or 1 up to the machine's cores; on a server with accounts only administrators can change it, and JACARIUM_WORKERS overrides it

### [DIAGNOSTICS]

Log Collection > Histogram, for sosreports and must-gathers: choose a date range and logs as in the Log Viewer and click Analyze - it finds volume and error-rate spikes, bursts of one message, new and stopped messages, rare errors and incidents, ranked, with a time chart, the busiest sources and Open in Log Viewer at the exact minutes; runs on several CPU cores, locally, nothing sent anywhere

The Log Viewer loads large logs much faster (a 1,000,000-line journal in about 3.5 seconds instead of 25), with the same results as before; the must-gather log search is faster too

Log Viewer: logs are read to the end - a line ending in a bare carriage return, or a word with letters such as the long s, no longer cuts the view short, fails a Histogram analysis or breaks a must-gather search

Log Viewer links can open a time window to the minute, not only whole days

### [UI]

The document preview's headings, code-block text, links, tables and quotes follow the theme's colours (the built-in themes look as before)

AI Chat: text and links in both chat bubbles are readable in every theme, and links are underlined

About: the header sits on the page in the theme's colours, without the purple box

Text on accent-coloured buttons, badges and chips follows the theme

### [SECURITY]

Caddy 2.11.9 in the container (through the security lane; FastCGI hardening and a fix of 2.11.8's PHP-index regression, neither used in Jacarium's configuration)


## What's New in v4.1.4

_2026-11-07_

### [DOCUMENTS]

Selecting text inside a code block, inline code or a document-link chip in the editor shows the selection again (it was drawn under the code block's background)


## What's New in v4.1.3

_2026-11-06_

### [DIAGNOSTICS]

must-gather NNCP: the patch ports ovn-controller adds to OVS bridges (localnet and bridge-mapping ports) no longer count as mismatches - they are listed apart as managed by OVN - and every mismatch is a row with the interface, the setting, whether it differs, is missing or is unexpected on the node, and the desired and actual values side by side; a Show only mismatches toggle

sosreport Network Configuration: the NetworkManager captures are read by what they are - nmcli connection lists such as --active and -f all are lists, not profiles; an Active column on the connection profiles; NetworkManager --print-config and the NetworkManager journal under Other NetworkManager files instead of passing for nmcli commands

sosreport Network Configuration: an interface counts as a bond's port only when its profile is a bond port of that bond, so a bond attached to an OVS bridge through an ovs-port (as on OpenShift nodes) is no longer reported as a missing slave; inactive profiles are marked as such

Coming back to Diagnostics from another page shows the open report with its styles at once (it showed unstyled, with an oversized icon, until the next navigation)

### [SECURITY]

The weekly rescan of the published SBOMs applies the release's VEX itself, so findings recorded as not affected or fixed no longer keep the rescan issue open


## What's New in v4.1.2

_2026-11-06_

### [SECURITY]

The container's Caddy is built with klauspost/compress 1.20.2 (GO-2026-6865 / CVE-2026-116591, a panic on crafted zstd frames, published 5 November), and the build checks the version; this is the container image 4.1.1 could not publish


## What's New in v4.1.1

_2026-11-06_

### [SECURITY]

oauthlib GHSA-3jp2-3mrg-2vxc (CVE-2026-49272) recorded as not affected: the flaw is in oauthlib's server-side device-code token endpoint, and the backend uses oauthlib only as a client for the Google Calendar sign-in; oauthlib 4.0.1 follows with the next dependency refresh

The PyPI release verifier counts code only: the same words in comments and docstrings no longer raise a red flag, while real imports and calls still do


## What's New in v4.1.0

_2026-11-06_

### [DOCUMENTS]

Links between documents: [[doc:...]] links to another document by its permanent id and always shows its current title, also after a rename or a move; the editor shows it as a chip, typing [[doc: or /link (or Insert > Link to document) opens a title search, [[doc:Some title]] is resolved by title and can be converted to a permanent link, and a deleted document or one not on this device shows as Document not found

Code blocks in the editor are drawn as blocks: a tinted, square-cornered background, the fence lines dimmed with the language as a small label, inline code marked, and syntax colours from the preview's highlighter for the code on screen

Switching between Editor and Preview keeps your place, in both directions, also on very large documents

The / command menu and the document-link picker open above the cursor when there is no room below, and scroll inside when neither side fits

### [DIAGNOSTICS]

sosreport: a new Network Configuration page - bonds (mode, primary and active port, failover, LACP, per-port link and failures), bridges including OVS br-ex and its uplink, every interface with the bridge or bond it belongs to, the NetworkManager connection profiles with secrets masked, routes and DNS, the nmcli output as collected, and markers where the configuration and the running state differ

must-gather: a new Node Network Config (NNCP) page - the NodeNetworkConfigurationPolicies with their desired interfaces and conditions, the enactments per node, and the actual NodeNetworkState per node compared with the desired state

Wide tables show a plain scrollbar instead of a scroll button, and nested key/value tables show their headers in full

### [SECURITY]

Electron 45.2.2: Chromium 156.0.8078.80 with Chrome's 29 October security fixes (CVE-2026-76024 and five more), through the security lane

Caddy 2.11.8 in the container (GHSA-r766-rf9f-588h and four more advisories; none reached this configuration), and the build checks the Caddy version

sqlite CVE-2026-119586 recorded as not affected: it is in the sqlite3 command-line shell, which the image does not carry, and the build fails if it ever does


## What's New in v4.0.3

_2026-11-05_

### [WORKFLOWS]

A click on a workflow in the list opens it at once (it used to wait a quarter of a second); a double click still renames it

### [SETTINGS]

About: the Show data folder button is a plain text button like the others


## What's New in v4.0.2

_2026-11-05_

### [SECURITY]

Python 3.14.10 in the Linux installers' backend (CVE-2026-115557, Critical: the eMudhra certificate distrust in Python's ssl); the installers now pin the exact Python version and the build checks the bundled one

Electron 45.2.1: Chromium 156.0.8078.75 with Chrome's 27 October security fixes, through the security lane

Caddy is built with Go 1.27.3 (GO-2026-6809); brotlicffi 1.2.1.0 in the Python lock (GHSA-9v8h-qqgm-4m35)

The urgent-update script installs exactly the reviewed version

### [DEPLOY]

Local logs, databases and .env files in any folder, and local tool folders, stay out of the container build


## What's New in v4.0.1

_2026-11-04_

### [DESKTOP]

The macOS, Windows and Linux installers build again: the open-source licence list of an installer covers what it ships (the app and its backend) and no longer expects the central server, which only the container carries

### [DEPLOY]

The container's licence list still includes the central server's packages; local tool folders stay out of the image build


## What's New in v4.0.0

_2026-11-04_

### [DESKTOP]

Requires macOS 13 Ventura or newer: the desktop app moves from Electron 42, which no longer gets security fixes, to Electron 45.1.0 (Chromium 156, Node.js 24.22.1), and Electron 44 dropped macOS 12

Connecting to a home server addressed by IP no longer sends an IP as the TLS server name (refused by newer Node.js)

### [DOCUMENTS]

Very large documents: scrolling a document of millions of lines no longer goes blank or jumps back to the end

The preview of a large document draws only what is near the screen (a 2,000,000-line preview in about half the time), and above 500,000 lines shows Rendering preview of N lines first instead of freezing

A collaborator's edits to a very large shared document refresh the preview with a short, size-based delay

### [SETTINGS]

Theme and Debug are categories of their own: Color Scheme and UI Scale under Theme, the debug status bar under Debug

Settings > Editor: Export custom words and Import custom words (a text file, one word per line, merged with the words already there)

About: the versions actually running (Electron, Chromium and Node.js on the desktop; Python and Node.js on the home server), Copy version info for bug reports, the security policy, private vulnerability reporting, the OpenSSF Best Practices badge, how to verify a release, and Show data folder on the desktop

About: credits for React, Electron, Node.js, Lucide, Yjs, Font Awesome and the spell-check dictionaries, and View all licences, the generated list of every shipped package with its licence text

### [SYNC]

The database export carries the custom spelling words, and Import Database merges them back (shown in the preview and the import summary)

### [DIAGNOSTICS]

Font Awesome 7.3.1 for the Diagnostics pages, with every icon on its new name and the bundled icon fonts down from 3.4 MB to 400 KB

### [DEPLOY]

The container's central server runs on Node.js 26.13.0 LTS

### [SECURITY]

Electron 45.1.0 includes Chromium's eMudhra certificate mitigation (GHSA-jr5w-w6x2-84p9); the app's own distrust list for its other HTTPS connections stays

The spell-check dictionaries are re-pinned to Electron 45.1.0's verified set

Dependency policy note: after an update through the security lane, Dependabot may fail for that package's dependents until it is 7 days old


## What's New in v3.8.0

_2026-11-03_

### [DOCUMENTS]

A new editor (CodeMirror 6): typing stays instant even in documents of tens of thousands of lines, with the toolbar, slash commands, find, the right-click menu, Home/End, live collaboration and remote cursors carried over

Spell checking that skips code blocks, inline code, links and [[...]] directives; right-click a misspelled word for suggestions and Add to dictionary

### [SETTINGS]

Settings > Editor: spell checking on or off, the spelling languages on Windows and Linux (English US, UK and Australian, Czech, Slovak) and the custom words

### [SECURITY]

Windows and Linux ship verified spell-check dictionaries instead of downloading them from Google's servers

curl-minimal 7.76.1-40.el9_8.9 in the container image (CVE-2026-8932); minimatch 11.0.3 in the build tooling (GHSA-g3hv-75wg-m249)

npm audit in two tiers: the shipped dependencies are kept clean at moderate and above, the build tooling at high and above, with the rest listed

### [DEPLOY]

Self-hosting guide: a Podman Quadlet unit and a pod file for podman kube play, both pinned to the release's signed image digest


## What's New in v3.7.2

_2026-11-01_

### [SECURITY]

VEX: minimatch's GHSA-g3hv-75wg-m249 (CVE-2026-118764) does not affect Jacarium - minimatch is only in the build and lint tooling (ESLint, electron-builder), not in the installers or the container image, and its patterns come from the project's own configuration


## What's New in v3.7.1

_2026-10-31_

### [DOCUMENTS]

PDF export: a table of contents whose entry has many sub-entries continues on the same page instead of jumping whole to the next one (a list item holding a nested list may now break between its sub-items)

Home and End in the editor go to the start and end of the current line (Home first to the line's text, then column 0); Shift extends the selection, and Cmd/Ctrl+Home/End still go to the start and end of the document

### [SECURITY]

Dependency policy: updates still wait 7 days, but a version that fixes a published advisory may go in from 2 days old, after publisher, signature, provenance and code-diff checks that are logged - now documented in SECURITY.md and enforced by the tooling

pyasn1 0.6.5 in the container image (GHSA-2qm8-x737-gmw5, GHSA-9m75-vc3g-4x39, GHSA-fm9c-5rcf-2q5p, GHSA-mm57-4v3p-rchx); follow-redirects 1.16.2 (GHSA-mrwp-f3q8-3g9p) and joi 17.13.9 (GHSA-4528-x5fx-h6hg) in the development tooling

Reusable verifiers for dependency updates: scripts/verify-pypi-release.py, scripts/verify-rpm-update.sh and scripts/verify-go-module.sh


## What's New in v3.7.0

_2026-10-30_

### [DOCUMENTS]

Right-click in the editor offers Cut, Copy and Paste (Cut and Copy when text is selected), with the keyboard shortcuts shown; the selection stays highlighted while the menu is open, and the arrow keys, Enter and Escape work in it

Media Library: Replace Image in an image's menu swaps the picture for a new one of the same type - same name, tags and links, so every document using it shows the new image (also on synced devices and in ZIP exports)

Media Library: Escape closes it (the innermost menu, preview or pending upload first), focus returns to where you opened it, and the Upload and Replace buttons stay in view

### [UI]

Every context menu in the app can be used with the keyboard (arrows, Home/End, Escape) and is announced properly to screen readers

### [TESTS]

Browser tests run against a production build with real mouse and keyboard input, and a check keeps every click-outside handler from swallowing clicks inside its own menu


## What's New in v3.6.2

_2026-10-29_

### [SYNC]

Sync retries a read that got no answer or a temporary server error (twice, after 0.3 and 0.9 seconds), so one dropped connection no longer leaves a device behind until the next cycle

### [UI]

The top-left logo button highlights as the same square as the navigation buttons, with the seasonal decoration inside it

### [SECURITY]

The weekly vulnerability rescan uses the VEX attached to the release, refuses to scan without one, and closes its tracking issue when a later rescan is clean

body-parser 2.4.0 now comes from Express 5 itself (the temporary pin is gone); eslint-plugin-react-refresh 0.5.7


## What's New in v3.6.1

_2026-10-29_

### [SECURITY]

The container's Node.js (the central server) is 24.22.1, which fixes CVE-2026-111497 in its bundled brotli decoder - a Critical flaw that is being exploited; the release's vulnerability scan reports no vulnerabilities


## What's New in v3.6.0

_2026-10-29_

### [DOCUMENTS]

Media Library: paste an image straight from the clipboard (Cmd+V / Ctrl+V) in the Upload tab, for example a screenshot, and name every upload before it is stored - pasted, picked or dropped; names are checked, and a name already in the library is stored as name-2

PDF export embeds the app's own fonts (Red Hat Text and Red Hat Mono) on every system, so a PDF made on macOS no longer looks bold next to one made on Linux; code in the preview uses Red Hat Mono everywhere, and italic and bold italic text use real italic faces

### [UI]

Seasonal logo decorations that appear by date: a pumpkin for Halloween (20 Oct - 2 Nov), a Santa hat (1 - 27 Dec), New Year fireworks (28 Dec - 3 Jan) and a glowing sword on 4 May

### [SECURITY]

The container image is now built on Red Hat's ubi9-minimal with Red Hat's Python 3.14: about 1.2 GB instead of 2.1 GB, no system Python 3.9, package manager or Node.js inside, no third-party package repository, and no known vulnerabilities at release

The image's web server (Caddy) is built with golang.org/x/net 0.62.0 and go-jose 4.1.6; xz-libs updated to Red Hat's fix for CVE-2026-34743

Password logins in the workflow SSH node keep working on the new image


## What's New in v3.5.1

_2026-10-28_

### [SECURITY]

The container image's web server (Caddy) is built with go-chi 5.4.0 (GHSA-j6qf-3m9c-vwj3)

The release's VEX records that the base image's system Python 3.9 is never executed (the app runs Python 3.14), and that the xz fix is applied once Red Hat's update has been public for seven days

### [DESKTOP]

Electron 42.11.17


## What's New in v3.5.0

_2026-10-27_

### [SECURITY]

URL fetching and the workflow REST nodes connect only to the address that was checked, so a hostname that switches to an internal address after the check (DNS rebinding) can no longer be reached

Express 5 for the desktop app's local server and the central server, with body-parser 2.4.0 (fixes the compressed-body denial of service GHSA-27r3-jxmh-p828); malformed JSON now gets a JSON error instead of an HTML page

### [WORKFLOWS]

New Workflow opens its tab again right away

### [TESTS]

Dependencies updated: React 19.3, Vite 8.3, ESLint 10.13, mermaid 12.2, Yjs 13.6.33, socket.io 4.8.4, Flask-Compress 1.25 (zstd), paramiko 5.1 and others; marked 18, markdownify 1.2 and quicktype 26 (the JSON to types tool now generates modern defaults per language, and its code is 55% smaller)


## What's New in v3.4.8

_2026-10-27_

### [SECURITY]

Every release now carries the Sigstore attestation bundle of each file, as FILE.intoto.jsonl next to it: provenance, and for the installers the SBOM and VEX attestations, verified before they are attached. Anyone can verify a download offline: gh attestation verify FILE --bundle FILE.intoto.jsonl --repo jacarium/jacarium

The bundles are listed in SHA256SUMS.txt, and releases 3.4.5 to 3.4.7 got theirs attached too


## What's New in v3.4.7

_2026-10-27_

### [SECURITY]

Jacarium earned the OpenSSF Best Practices passing badge (project 15975), now shown in the README

The release workflow's shell steps pass actionlint's shellcheck checks

### [DEPLOY]

Development snapshots say clearly when the export was not confirmed


## What's New in v3.4.6

_2026-10-27_

### [DOCUMENTS]

The / command menu jumps back to the first entry as you type

### [SECURITY]

Release verification: the container images' per-architecture SBOM attestations are verified before a release is created (missing ones now stop the release)

The GitHub Actions workflows are checked with actionlint (pinned and checksum-verified) in the tests and in CI, so a workflow GitHub would refuse can no longer reach a release

Interim development snapshots: main is published to the public repository between releases as signed commits, for review (no tag, no installers); their messages pass the privacy scan

CONTRIBUTING.md: how to report bugs and propose changes, the coding standards and the test policy

### [TESTS]

Lint is clean and stays clean: npm run lint fails on any warning


## What's New in v3.4.5

_2026-10-27_

### [SECURITY]

Release pipeline fix: every installer gets its SBOM attestation (the x64 AppImage was missed in 3.4.4), and a check before the attestations fails the build if an installer is ever left out

Release runs are titled by their version in GitHub Actions


## What's New in v3.4.4

_2026-10-27_

### [SECURITY]

Release pipeline fix: the release workflow is accepted by GitHub again (3.4.3's was refused before it ran), so cosign signs in to Quay with the release's short-lived keyless robot token and the images get their cosign signatures and SBOM and VEX attestations in the registry


## What's New in v3.4.3

_2026-10-27_

### [SECURITY]

Release pipeline fix: cosign signs in to Quay with the release's short-lived keyless robot token, so the container images get their cosign signatures and their SBOM and VEX attestations in the registry (3.4.2's images were pushed and attested with GitHub, but cosign was refused)


## What's New in v3.4.2

_2026-10-27_

### [SECURITY]

Release pipeline fix: the container image's SBOM attestation carries a package-level copy of the SBOM (every package, licence and dependency; the file list left out), as the full document is over GitHub's 16 MB attestation limit. The full SPDX and CycloneDX SBOMs are still attached to the release

The weekly vulnerability rescan reads each image SBOM once, and the installers' SBOMs are checked against the attestation size limit when they are built

Versions follow Semantic Versioning from now on: patch releases for fixes and security updates, minor releases for new features


## What's New in v3.4.1

_2026-10-27_

### [SECURITY]

Release pipeline fix: the SBOM and VEX attestations name their exact files, so the release's provenance, SBOM and VEX attestations, the cosign-signed image and the draft release complete (v3.4.0 was tagged but stopped at that step)

Every image build names its target platform and checks the built image's architecture before it is deployed

Version numbers: the patch now runs 0-99 (3.4.9 -> 3.4.10), as releases are more frequent


## What's New in v3.4.0

_2026-10-27_

### [SECURITY]

First release published with the full supply-chain set: SLSA Build Level 3 provenance, SPDX and CycloneDX SBOMs, a cosign-signed container image, signed release commits and tags, a VEX statement, and a Grype gate that blocks images with fixable High or Critical findings (v3.3.8 and v3.3.9 were tagged but stopped by the new release checks before publishing)

Caddy in the container image is built from source with Go 1.27.2 and golang.org/x/net 0.60.0, fixing the Go advisories the upstream image still carries

The base image's unused Node.js and npm are removed from the container image

Release pipeline fixes: the installer builds honour the approved cooldown exceptions, verified tool downloads on macOS, VEX statements that match the scanned images


## What's New in v3.3.9

_2026-10-26_

### [SECURITY]

First release with the full supply-chain set (as planned for v3.3.8, whose release workflow failed before publishing): SLSA Build Level 3 provenance, SPDX and CycloneDX SBOMs, a cosign-signed container image, signed release commits and tags, a VEX statement, a Grype gate and continuous scanning, a reproducible container image

Fixed the release pipeline: the installer builds honour the approved cooldown exceptions, and the verified tool downloads hand back only the tool's path

Container image security updates: a newer Red Hat UBI 9 base (ca-certificates and OS fixes) and Pillow, brotli, certifi, filelock

### [DIAGNOSTICS]

Pod READY and STATUS as kubectl shows them, init containers shown apart; chips that never overflow and long lists that fold past 15; no overlapping text in tables


## What's New in v3.3.8

_2026-10-26_

### [SECURITY]

SLSA Build Level 3 provenance for the desktop installers and the container image: built by an isolated reusable workflow, verified by the release before publishing (gh attestation verify)

SBOMs in SPDX and CycloneDX for every installer and the image, attached to the release and attested

The container image is signed with Sigstore cosign (keyless, recorded in the Rekor transparency log)

Release commits and tags are signed and verified before they are pushed

A VEX statement (OpenVEX) with every release, saying which scanner findings affect Jacarium and why

Continuous scanning: OSV-Scanner on the lock files, a Grype gate on the image, a weekly rescan of the published SBOMs

Reproducible container image: 18 of 19 layers byte-identical between two builds, checked weekly

OpenSSF Scorecard, CodeQL code scanning and Dependabot (7-day cooldown); SECURITY.md with private reporting and response targets

Container image security updates: a newer Red Hat UBI 9 base (ca-certificates and OS fixes) and Pillow, brotli, certifi, filelock

### [DIAGNOSTICS]

Pod READY and STATUS as kubectl shows them: finished init containers no longer counted, failing init containers shown as Init:CrashLoopBackOff, an Init containers section on the detail

Chips never overflow: long labels wrap inside them, long lists show the first 15 with Show more

No overlapping text in tables and detail pages, including Field ownership paths


## What's New in v3.3.7

_2026-10-26_

### [DIAGNOSTICS]

Must-gather Log Viewer under Log Collection: every collected log (containers current and previous, host services, node journals, network), merged on one timeline, the same design as the sosreport viewer

Log Viewer: search, exclude, level and source filters run over all the selected logs on the server; per-container and per-service chart; a date-range picker that highlights the selected range; loading progress and Cancel

Open logs from a pod, a node, a Log Collection row or a crash finding goes straight to the Log Viewer with those logs loaded

Detail pages for pods, nodes, deployments and the other workloads: findings for the object, structured sections, recent changes from managedFields and a JSON viewer with search, folding and masked secrets

Tables fit the screen without a horizontal scrollbar: text wraps, numbers stay on one line, low-priority columns move into the expanded row

Clicking a chart bar filters by that exact bar on every chart

Journal logs in every journalctl format (incl. microseconds) show the real time, node and service

Pages with nothing to report show only their findings; Audit without audit logs and empty must-gather lists no longer show an empty card

Fixed: must-gather lists with an empty items field, Blame's expanded command rows and return codes, Export CSV downloading from Diagnostics

### [UI]

Links follow the theme, and every control keeps its rounded corners in every theme

### [SECURITY]

The privacy scan also catches IP addresses written as host names (ip-192-0-2-10)


## What's New in v3.3.6

_2026-10-24_

### [DIAGNOSTICS]

Every Diagnostics page opens with a Findings strip: problems first, worst first, with links to the related page; missing data is explained there and never reported as all clear

One design across every Diagnostics page: compact filter bars, rounded tables with sort markers, expandable rows, one pager, readable chips and meters coloured by the same thresholds as the findings

Charts stay inside their cards, show every label, size their bars to the number of categories and use the same colours as the badges; long gaps in time series show as a marked break

Audit for must-gather: search every API audit event by user, verb, resource, namespace, status, category and time, with request bodies and what changed when they were recorded

Processes, Services, PCI, Disk Usage, Scheduler Debug, C-States, SAR, Log Viewer, Pod Disruption Budget and Pods per node reworked for troubleshooting

Parser fixes for RHEL 7 to 9 and OCP 4 outputs: PCI, SAR (12-hour locales, RHEL 9 files), Scheduler Debug, LVM, free, ps threads, Pacemaker, HAProxy and cgroup v2

### [UI]

Buttons share one set of theme colours with readable contrast in every theme

### [SECURITY]

Updated body-parser, Electron, fast-uri, undici and zod for newly published advisories

The app's own HTTPS requests refuse certificates from the compromised eMudhra intermediates


## What's New in v3.3.5

_2026-10-23_

### [DIAGNOSTICS]

Log Collection pages for sosreport and must-gather: a size summary with the split by section or directory, the largest file, and one full-width table with a size bar on every row

Log files are sorted largest first, with Name and Size headers to re-sort, section chips and a search box

New must-gather Log Collection page (last in the sidebar): top-level directories, namespaces, container logs (namespace / pod / container), host service, audit and network logs by size

### [SECURITY]

Updated DOMPurify for a newly published critical advisory, and Electron for a moderate one


## What's New in v3.3.4

_2026-10-22_

### [DIAGNOSTICS]

Stack Traces, Hung Tasks and OOM Killer are redesigned: a summary with counts, a timeline and top modules or processes, identical events grouped (×N), and each event's details, stack and raw log lines one click away

Stack Traces now finds BUG, Oops, general protection faults, soft and hard lockups, RCU stalls and panics as well as warnings; the faulting frame is marked and unreliable frames are dimmed

Hung Tasks are grouped by where the tasks were blocked, with how long each was stuck

OOM Killer shows who was killed, how much memory it used, why (the whole machine or a cgroup limit) and the top memory users at that moment

The kernel tabs read the journal, dmesg and var/log/messages including rotated .gz files, on RHEL 7 to 10, without duplicates

Log Viewer now sits under Log Collection

New Sos Report > Blame: where the sos report's own collection time went, with charts of plugin run time, return codes and a timeline, and each plugin's commands

Charts keep working after switching between dark and light

### [AI]

AI Chat and Robin use the app's normal text size; headings in messages are only slightly larger

Robin formats your own messages the same way as the AI Chat sidebar


## What's New in v3.3.3

_2026-10-21_

### [AI]

Add as AI Context for a whole document or a workflow now sends its real content (it was empty in 3.3.2); a workflow is described step by step with its connections

The context sent to the AI no longer names the document, board or workflow, or its category

An empty or missing context is shown in red and never sent

### [UI]

Right-click AI Chat, Quick Notes or Team Chat in the compact sidebar to open it on the right; each panel reopens on the side you closed it on

Settings > Shortcuts: Open AI Chat, Open Quick Notes and Open Team Chat open the panel on its side

Team Chat's message box matches the AI Chat's

Export as JSON in Workflows, Kanban and Tasks opens a window where you can copy the JSON or download the file

Tasks: right-clicking a category opens its menu again (Export Category)

Phone: the sidebar drawers meet the bottom bar with no gap


## What's New in v3.3.2

_2026-10-21_

### [DOCUMENTS]

Ask AI About This (right-click a selection) opens Quick AI with the highlighted text included, and the answer goes on its own line below it

Add as AI Context for a selection: right-click highlighted text to start a new AI chat about just that text

### [AI]

Add as AI Context opens a new chat with your default model and sends the document's real content, clearly marked as a document

The context window has a Document tab with exactly what the AI receives (editable) and a Privacy tab: switch hiding per type or per value, never-hide and always-hide lists, or turn it off for one chat

Hidden values look like [REDACTED_HOST_1], and public names such as ghcr.io, quay.io or github.com are no longer hidden

AI Chat and Robin show headings, lists, horizontal rules, tables, callouts and code blocks properly

The bin clears the conversation when it is the only one, and removes it from the list when there are several

### [UI]

Import from JSON on Kanban, Tasks and Workflows uses the same window as Documents: paste or upload, Dry Run, and merge newer copies into what you already have

Right-click the bell in the compact sidebar to clear all notifications

Selecting an item in a sidebar no longer makes its text shift

The mouse wheel scrolls the tab bar sideways when the tabs don't fit

### [SECURITY]

Updated vite and follow-redirects for newly published high-severity advisories


## What's New in v3.3.1

_2026-10-20_

### [SETTINGS]

Settings > Shortcuts: every keyboard shortcut is listed and can be changed, removed or reset, per device; the desktop menu follows at once

The shortcut recorder warns before you pick keys another action already uses, keys your system or browser takes first are refused, and Linux habits such as Ctrl+Shift+C get a warning

Copy this device's settings to your account opens as its own window on top of Settings, and lists each setting by its name in Settings

### [UI]

No more shortcuts that switch pages by accident (Ctrl+Shift+C opened Calendars); assign your own in Settings > Shortcuts if you want them

Bold, Insert link and Replace have no shortcut by default; Find (Ctrl/⌘+F), Find in Files (Ctrl/⌘+Shift+F) and the command palette (Ctrl/⌘+K) stay

Tabs in the Media Library, the import dialog and under Robin's replies have the app's straight underline


## What's New in v3.3.0

_2026-10-20_

### [DESKTOP]

Fedora and RHEL: install and update Jacarium with dnf - sudo dnf copr enable robincernin/jacarium, then sudo dnf install jacarium (Fedora 42 and newer, RHEL 10 with EPEL)

The packages are the official release builds, checked against the release's SHA256SUMS.txt, and are built automatically when a release is published


## What's New in v3.2.9

_2026-10-20_

### [SETTINGS]

Settings used by this device: choose This device or My account at the top of Integrations and AI Providers once the desktop is linked to your home server

My account: the desktop uses your account's settings from the server, the same ones your phone uses, keys included; keys stay in your system keychain and are never shown

Everyone shows the server-wide defaults: read-only, or editable by an administrator after confirming the password

Each field says where its value comes from (your account, everyone or not set), and a change made on another device is never overwritten silently

Copy this device's settings to your account: a one-time offer, also under General > Home server

Unlinking the device or signing out removes your account's keys from this device


## What's New in v3.2.8

_2026-10-19_

### [AI]

Quick AI (/ai), Ask AI, the AI panels in Quick Notes and the quiz and grid generators use your Default AI Provider and Model from Settings, on the desktop and the web

With no AI provider set up, they say so ("No AI provider configured - set one in Settings > AI") instead of showing a backend error


## What's New in v3.2.7

_2026-10-19_

### [DOCUMENTS]

A tidier editor toolbar: Bold, Italic, Strikethrough and Code; one Heading menu that shows the current level; one List menu (bullets, numbers, task list) with indent and outdent; Link; and one Insert menu

Insert menu: table, image, table of contents, the five callouts, quote, horizontal rule, code block, and a PDF section with page break, blank page, centered page, page header and page footer

Type / for the same blocks: /hr, /quote, /toc, /code, /pagebreak, /blankpage, /centerpage, /header and /footer

Shortcut hints match your system (⌘B, ⌘I, ⌘K on a Mac, Ctrl elsewhere); Tab and Shift+Tab indent and outdent inside lists

On a phone the toolbar fits on one row, with the rest under ⋯, and its menus open above the editor

### [TASKS]

The done checkbox is back on every task card: click the circle to mark a task done, click again to undo

### [CALENDAR]

Sync active calendar moved from the sidebar header into the ☰ menu

### [AI]

Claude chats work again, with an API key and with Vertex AI (the newer Anthropic library no longer accepts a temperature)

OpenAI chats work again

Robin with a thinking model (qwen3, deepseek-r1) has room to answer, and a follow-up question is answered instead of the first one again

Robin searches the current text of your notes, and rebuilds its index when the search model changes

Robin no longer says a local model is external, and a new chat starts from your Default AI Provider and Model

Settings: the temperature hint says what it applies to; Claude uses its own default

The re-check button on the "backend offline" banners shows again


## What's New in v3.2.6

_2026-10-19_

### [DOCUMENTS]

Callouts: write > [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION] to get a coloured block with an icon, the same syntax as GitHub

Callouts take an optional title (> [!WARNING] Before you deploy) and can be folded with > [!TIP]- (closed) or > [!TIP]+ (open)

Callouts print as coloured blocks in PDF export, folded ones printed open, and show on the phone too

Insert callout in the editor toolbar, or type /note, /tip, /important, /warning or /caution

The "/" popup lists the built-in commands (callouts, Quick Workflow, Quick AI, Quick Task) above your templates, and nothing runs until you press Enter; paths like /usr/local/note stay plain text

Tab bar on a narrow window: the "N open" list has square corners and opens above the sidebar


## What's New in v3.2.5

_2026-10-19_

### [SYNC]

A document opened on another device no longer shows up as two tabs, and closing it closes just that tab

Tabs that were already doubled are merged into one when the app opens

### [DIAGNOSTICS]

Log Viewer: the (?) button is gone; the Search logs and Filter out tooltips explain the search syntax


## What's New in v3.2.4

_2026-10-19_

### [DIAGNOSTICS]

Log Viewer: the date range slider shows its line again, with the chosen range highlighted

Log Viewer: the file picker, Get Date Range, Load Logs and Export CSV sit on one tidy toolbar, with Search logs and Filter out on the row below

Log Viewer: filters keep applying after Load Logs or a new date range, and the counts and Export CSV follow them

Log Viewer: searches with an apostrophe (can't) or a backslash (C:\temp) now match, and typing stays quick on long logs

Log Viewer: you can switch between levels directly, and the process list follows the chosen level

Log Viewer: a date range no longer drops its first entry

Log Viewer: levels are read the same way for every log file; a word like "preferred" no longer counts as an error, and a line that states no level shows as Other


## What's New in v3.2.3

_2026-10-18_

### [WORKFLOWS]

Phone layout: a Transform shows its whole code, wrapped to fit, and an untouched one shows its default code

Phone layout: a step's inputs are listed under Inputs, naming the input and the step it comes from (for example left ← REST API); tap one to jump to that step

Phone layout: the steps of a workflow are evenly spaced

### [SYNC]

A tab opened on another device now shows its content straight away, even when it arrives before the document itself


## What's New in v3.2.2

_2026-10-18_

### [WORKFLOWS]

Phone layout: a running workflow shows each step live (running, done or failed, with the error), follows the step that is running, and has a Clear button next to Stop

Phone layout: workflow steps show their content in full: the method and whole URL of a REST API call, several lines of a Transform's code (tap for the rest), SSH commands and variable names

### [SYNC]

Open tabs follow you: the documents, boards, task lists, calendars and tools you have open appear on your other devices signed in to the same self-hosted server, and closing a tab closes it there too. Only names travel, never content; the tab you're looking at is never switched under you

### [SETTINGS]

Application Settings > General: "Sync open tabs across devices", on by default (greyed out until this device syncs with a server)

### [UI]

Phone layout: the Tools page has the "N open" menu to switch between and close open tools, like Documents

### [DEPLOY]

Deploying to a home server starts the Podman machine on a Mac when it isn't running and builds there, instead of falling back to a slow build on the server


## What's New in v3.2.1

_2026-10-17_

### [TASKS]

Task cards are easier to read in the light theme: every label and button has stronger contrast, and completed tasks are no longer faded

Taskwarrior: a task that hasn't changed is no longer re-saved and sent round your other devices

Taskwarrior: the safety backup taken before the first sync is saved again

### [AI]

Robin: a fresh profile starts with one chat instead of two

### [UI]

New: a phone layout. Open a self-hosted Jacarium in your phone's browser and it switches to a layout made for phones, with a bottom bar, drawers for the sidebars and a menu button on every list item. In the light theme the top and bottom bars stay dark

Phone layout: workflows are view-only; edit them on the desktop


## What's New in v3.2.0

_2026-10-16_

### [AI]

Settings: on/off options are toggles (debug status bar; Bedrock and Vertex AI)

### [SYNC]

Tests leave no orphans behind; the desktop engine refuses to sync with its local backend

### [SECURITY]

README and SECURITY.md: the optional, off-by-default update check is the only request the app makes on its own

### [UI]

Toggle: anchor the knob to the track's left edge

### [DESKTOP]

Tell people when a newer Jacarium is out (opt-in release check)

Linux: the app icon for every window, on X11 and Wayland

### [DEPLOY]

rebuild.sh: container builds keep their node_modules and venv in named volumes

### [TESTS]

Linux .rpm without /usr/lib/.build-id links: no file conflict with other Electron apps

### [MISC]

publish-release.sh: resuming is explicit (--resume); re-review fixes

publish-release.sh: fixes from review - resume, branch and remote checks, notes review

scripts/publish-release.sh: release to GitHub in one command

Docs: the optional update check, and updating a self-hosted server


## What's New in v3.1.9

_2026-10-15_

### [DOCUMENTS]

Central server enforces Read & Write on shared documents and boards

Board and document permissions: shared items are visible to the whole team, read-only without Read & Write

### [KANBAN]

Remove the empty "Check for shared updates" buttons (Documents, Kanban, Tasks)

### [TEAM]

Self-hosting: how to share the container on your network (LAN address, certificate, firewall), and a README pointer

Drop the client's dead HTTP polling of the central server

"Sync Changes" works for Read & Write members

Team sharing says "Share with the Team" everywhere (text only)

### [DESKTOP]

README: .rpm downloads for Linux (Fedora, RHEL), and the minimum distributions

README: download the desktop app from GitHub Releases (which file, macOS Open Anyway, Linux, verifying)

package-lock: the root funding entry where npm writes it

### [DEPLOY]

Self-hosting from the published image: quick start in the README and docs

Containerfile: node and caddy pinned to their multi-platform digests

rebuild.sh: a python3.14 on the PATH first (actions/setup-python on CI; Homebrew's here)

rebuild.sh: electron-builder --publish never (it only builds; the release workflow publishes)

### [MISC]

GTFOBins tool: credit to gtfobins.org

export-source.sh: export the dot-files a build needs (.gitignore, .nvmrc, .npmrc, container ignore files)

README: no Intel Mac download (lancedb and pylance ship Apple silicon wheels only)


## What's New in v3.1.8

_2026-10-15_

### [DOCUMENTS]

README: the split view next to the Documents screenshot

### [DIAGNOSTICS]

README: no Diagnostics screenshot, no log viewer mention

### [SECURITY]

SECURITY.md: private vulnerability reports, supported versions, how Jacarium is kept secure

### [UI]

README: a phone gets the web app in its browser, not a mobile-optimised app

Support Jacarium: GitHub Sponsors next to Ko-fi (About, desktop About)

### [DESKTOP]

package-lock: the root package's funding field, as npm writes it

### [TESTS]

The previous app name is gone from everything users read: Jacarium everywhere

### [MISC]

CHANGELOG.md renders to the end: "&lt;" is written as &lt;

Review fixes: the screenshot allowance checks WebP bytes; README claims match the app

README is the project's pitch; release notes move to CHANGELOG.md, guides to docs/

export-source.sh: fixes from review

scripts/export-source.sh: mirror a committed version into a publishing checkout


## What's New in v3.1.7

_2026-10-15_

### [TEAM]

Licence: AGPL-3.0 (was MIT)

### [SETTINGS]

About: report-an-issue link, the licence links to its text, credits for the fonts and React Flow

### [UI]

Support Jacarium: tip on Ko-fi (About, desktop About, README, FUNDING.yml)

About: source code link (github.com/jacarium/jacarium) and the author's GitHub

### [MISC]

Drop .github/FUNDING.yml while the repository is private

Screenshot workflow: five clear columns, wires without loops, the minimap corner kept free


## What's New in v3.1.6

_2026-10-15_

### [DOCUMENTS]

QuickWorkflow: reuse FloatingSSHTerminal for the interactive SSH window

### [WORKFLOWS]

Workflows: cloud wording back for sharing actions

Command palette: a proper search field, and arrow keys that scroll the list

Workflows: "Export Workflow (JSON)" in the context menus

Workflows: wiring feedback, snap to grid, align / distribute, auto-tidy, shortcuts help

Workflows: node search in the library and a quick-add palette

Workflow canvas: Figma/Blueprints-style navigation

Workflow canvas: pins on the node border, wires that end at them, themed chrome

Workflows: undo and redo on the canvas

Workflows: retire the CloudSync-era leftovers, keep team sharing

InteractiveSSHTerminal: split the session, tab completion and command sidebar

WorkflowList: split the menus and rows out, dedupe the cloud actions

WorkflowBuilder: move the canvas interactions into useWorkflowCanvas

WorkflowBuilder: move the library actions into useWorkflowLibraryActions

WorkflowBuilder: move the editor session into useWorkflowSession

WorkflowBuilder: extract the Base64 modal, bulk-move modal and tab menu

Workflow nodes: shared field editors, hooks and body blocks

Remove unused workflow code

Workflow engine: one execution context, input resolution split from node logic

### [CALENDAR]

Settings text no longer points users at the README

### [UI]

Context menus: every Delete item is red, icon included

Context menus: icons for every action

Node library filter: magnifier and clear button inside the field

Connection notices once for the app: no Offline/Online pair at start, none lost on a page switch

### [TESTS]

Workflow engine: pin the current execution semantics with tests


## What's New in v3.1.5

_2026-10-14_

### [MISC]

Screenshot tool: neutral theme, split-view shot, free backend port

Screenshot tool with synthetic content for the website


## What's New in v3.1.4

_2026-10-14_

### [DIAGNOSTICS]

Diagnostics card radius is the token without !important

Diagnostics tab frames follow the app theme

### [SYNC]

Sync safety snapshots: once per replica, three kept, labelled

One connection indicator for the home server

### [SETTINGS]

Settings opens on the integration the page asked for

Backend integrations work whenever they are configured

### [UI]

What's New is one list per major line, grouped by category

### [TESTS]

Orphaned-banner test counts only the cleanup's backend calls


## What's New in v3.1.3

_2026-10-14_

### [CALENDAR]

Google Calendar is optional

### [SETTINGS]

Offline Mode wording matches what it blocks

### [TESTS]

scripts test finds the end of the README history by its heading


## What's New in v3.1.2

_2026-10-14_

### [TEAM]

Connection-status callbacks read the { connected } they are given

Central server names itself "Jacarium central server"

Game share pages work behind the console's /central prefix

### [SECURITY]

Sign-in page without the icon and the password-recovery hint

### [UI]

Tab strips are square, like the sidebar list rows

### [DEPLOY]

Deploy removes the unused enrollment secret of 3.0/3.1

### [TESTS]

Taskwarrior follow test compares import stamps as a window

What's New live test measures scrolling with a synthetic long entry


## What's New in v3.1.1

_2026-10-14_

### [TEAM]

Central server through the home server only, Cloud Sync settings removed

### [SECURITY]

Root certificate endpoint answers without a sign-in

Desktop pins the home server's CA root, not its renewing certificate

### [DEPLOY]

One container: the central server runs inside the console image


## What's New in v3.1.0

_2026-10-14_

### [DOCUMENTS]

Documents: sync notices in the editor's notice strip

### [DIAGNOSTICS]

Diagnostics: Security overview, DPDK guard and parser fixes

### [TEAM]

Central server behind the console at /central, account tickets instead of pairing

### [TESTS]

Brand pages test: read the sync protocol from protocol.json


## What's New in v3.0.3

_2026-10-13_

### [DOCUMENTS]

Documents open local first; the server's changes arrive in the background

### [TASKS]

Rewrite only another machine's Taskwarrior paths at import; test and README follow-ups

Taskwarrior follows imports and the first pull, with this device's paths

### [WORKFLOWS]

Workflows rows use the shared list row

### [JIRA]

Jira is optional

### [SETTINGS]

The old-database offer only where an old database exists

Administer the home server from the desktop app

### [UI]

Sidebar lists: square full-width rows everywhere

### [DEPLOY]

Browser deployment: static files by existence, the entry and hashed assets explicit

Browser deployment: the built files are public, with a real favicon.ico

rebuild.sh: the mac default is the dmg

rebuild.sh: default package format per platform

### [TESTS]

generate.py: --copy-to no longer deletes its own copies

Mock sosreport and must-gather for trying the Diagnostics page


## What's New in v3.0.2

_2026-10-13_

### [DOCUMENTS]

Documents context menu: the Preview item is text only

Keep the Documents tab strip working where CSS.escape is missing

Make the Documents tabs usable on a phone

### [JIRA]

Jira proxy: refuse a bad path before checking the configuration

Make the Jira site a setting (JIRA_URL) with no built-in default

### [TEAM]

Rename the central server folder to jacarium-central

### [SECURITY]

Privacy scan: keep its own comment out of the user@IP check

Add a privacy scan for the source archive; strip icon metadata

### [UI]

The mark follows the gradient colour schemes

Sidebar mark opens Settings

Menu items and fields: the shared look everywhere

Text buttons and menus: text only

Jacaranda dark theme

Empty states, headings and the last decorative icons

Neutral colours from the theme tokens

Buttons and form controls: one radius, normal weight, no icons in text buttons

UI primitives and design tokens

Sora as the app font

Rounded corners across the app

Brand pages: sign-in hero, About, What's New and downloads headers, sidebar mark

Jacarium icon and brand sources

Neutral placeholders, prompts and examples

Make What's New text only

### [DESKTOP]

Packaged-app launches are isolated or refused

### [DEPLOY]

One entry point per task for the shell scripts

### [TESTS]

Code highlight test: the dark code block background comes from the token

Import fixtures from the previous name

### [MISC]

Rename the internal identifiers and paths

Rename the app to Jacarium

Neutral wording in comments, tests and examples

Add the MIT license; keep the desktop metadata's version in step


## What's New in v3.0.1

_2026-10-12_

### [SYNC]

Upload what a linked profile already had; package protocol.json; the home server ignores Offline Mode

### [DEPLOY]

Publish the source code next to the desktop installers

publish-desktop --build starts from a clean dist-electron

### [TESTS]

Fix the npm audit finding in http-cache-semantics (GHSA-ch52-4w7c-c8xp)


## What's New in v3.0.0

_2026-10-12_

### [DOCUMENTS]

Cloud Sync is a Settings tab; the Documents menu loses its Cloud Settings entry

Share the merge rules between import and sync; keep each account's records on the server

Use the backend's browser-mode services and move Settings to the Documents menu

Offer page size and orientation for the Documents PDF export

Remove the jsPDF/html2canvas PDF exporter; the desktop app prints PDFs

Export Documents to PDF with Chromium's print engine under Electron

### [TASKS]

Check the Taskwarrior version without rc overrides; count only image inputs; adapt the bundle guard

Close the Taskwarrior command-execution holes and confine instance paths

Say "backend not reachable" on the Tasks page instead of blaming Taskwarrior

### [WORKFLOWS]

Run the central server on Node 24 with a working health check

### [AI]

Turn SSH connection reuse off behind the proxy; load the configured settings file in the AI models route

Send system prompts to Gemini as a system instruction

Move Gemini chat from the deprecated google-generativeai SDK to google-genai

### [DIAGNOSTICS]

Keep the desktop's Diagnostics directory string as the user typed it

### [TEAM]

Send the session cookie with every backend request

The cloud identity is the account: one identity on every device, paired once

Cloud settings: explain how to pair a browser and say why a connection test failed

Deploy the central server for browser users: SAN certificates, image cleanup, health, clear CORS setup

Let the browser app's origin through the central server's CORS without locking out the desktop

Show the chosen display name in the games and on the Kanban board too

Give each browser its own cloud-sync identity instead of unknown@unknown

Apply the 7-day min-release-age rule to central-p2p-server

Fix central-p2p-server npm audit findings

### [SYNC]

Desktop-to-server version check, and the desktop installers served by the server

Admin hardening, sessions, an audit log, and "Delete all my data on the server"

Switch accounts cleanly in one browser or one desktop profile

Taskwarrior follows the account: tasks reach every device's own Taskwarrior

Link a desktop profile to the home server with a device token

Synchronise the app's database with the home server

### [SECURITY]

One look for the Settings dialog, with Users, Audit and the data deletion

Recover a forgotten password from the server: reset-password and list-users

Adopt a container's pre-accounts data when the first administrator is created

Keep every account's files apart on the server

Add sign-in with accounts to the browser deployment

Describe what the browser deployment refuses without a sign-in

Bump source-map-js and override global-agent to fix npm audit findings

Override katex and postcss-selector-parser to fix npm audit findings

Bump proxy-addr and joi to fix npm audit findings

### [SETTINGS]

Sign in from the app: setup and sign-in pages, one database per account

Refuse process-steering names in Settings saves

Make the app degrade cleanly in a plain browser

### [UI]

Drop the Tailwind v3 sRGB palette shim; use Tailwind 4's oklch palette

Migrate the build from Tailwind CSS 3.4 to 4.3

Point both Tailwind stylesheets at their config with @config

Pick What's New versions from a dropdown, one at a time

### [DESKTOP]

Desktop profiles: several sets of data in one installation, with a picker

Keep the Settings dialog's secrets out of the desktop renderer

### [DEPLOY]

Survive a redeploy in an open browser: cache headers, assets kept, reload once

Tell the target which components are unchanged, so it never restarts them for a retagged image

Deploy with sign-in by default; leave a component alone when its inputs did not change

Deploy the browser console and the central server to another host over SSH

Build the deployment image in docker format so the HEALTHCHECK works

Refuse to start the deployment when its image is not built

Remove the container images a build supersedes, by this project's label only

Run the backend on Python 3.14 locally and in the container

Fix the backend's vulnerable Python packages and lock one set of versions for venv and container

Package the app for a browser: one UBI 9 container with Caddy and gunicorn

### [TESTS]

Test two browsers syncing through a real central server container

Test the Electron PDF export against the browser exporter

Dismiss What's New and emulate focus in the visual snapshot driver

Add real-app visual snapshot driver and Tailwind regression test

### [MISC]

Remove the backend's unused machine ID endpoint

Remove the unused Flatpak manifest and its build script

Add the backend routes the app needs when it runs in a browser

Rewrite Tailwind class names for v4 across the app and legacy templates

Bump shell-quote to 1.11.0 for GHSA-pqg4-j6r4-53mv


## What's New in v2.6.0

_2026-10-03_

### [DOCUMENTS]

Make the Find in Files selection visible and drop its focus outline

Restyle Find in Files and scope it with a category dropdown

Show the whole document in a resizable Find in Files preview

Replace Documents sidebar search with a Find in Files window

Rework Documents import/export with dry run, merge modes and images

Keep double spaces in the Documents editor on macOS

Export/import tasks as per-instance TaskWarrior JSON

Add "Create Document In" to the Tasks right-click menu

Add /task command with Quick Tasks window in Documents editor

Highlight python/go/bash/yaml/json code blocks in Documents preview

Make export/import terminal panes follow light and dark themes

Fix merge DB import and add Dry Run with import statistics

Bake arrowhead markers into SVG export so Illustrator keeps edge lines

Inline computed styles in SVG export so edges survive CSS-less viewers

Add Download SVG context menu on Mermaid diagrams; stop needless redraws

Ensure readable Mermaid labels in dark mode

Recalibrate editor gutter when the textarea remounts after preview

Fix trailing blank page in Documents PDF export

Add Mermaid diagram support to Documents preview and PDF export

Fix duplicated document categories and self-heal existing duplicates

Use overlay scrollbars on Linux to remove sidebar right-edge gap

Render GTFOBins comments as sanitized Markdown

Add GTFOBins reference tool under a new Security category

Fix uneven word spacing in Documents PDF export

Fix sub-pixel gutter/cursor misalignment in the Documents Page editor

Fix Documents Page gutter line numbers drifting out of sync

Add progress modal to database, document, and category exports

PDF export: header/footer directives, page numbers, and ToC/text fixes

Add Table of Contents insert button and clickable PDF links

Add Export PDF to the single-document context menu

Add heading ids to document preview so ToC anchor links work

Add Export Document (ZIP) to the single-document context menu

Fix dark theme on locked-documents bulk delete modal

Add global preview-all-documents state to the preview toggle

Fix Ctrl+F highlight misalignment caused by line-height rounding

Fix middle-click tab close pasting clipboard text into editor

Move offline document banner below the toolbar

Add middle-click to close document tabs

Fix two more unclamped context menus found in a codebase-wide audit

Match merge-imported documents by a stable UUID, not title+category

Add opt-in merge mode to database import

Repair broken syntax in orphaned FloatingDraft and AskAIPopup

Replace remaining native dialogs in documents, AI chat and kanban

Migrate locked-document delete to shared typed-confirmation modal

Switch DocumentsPage list state to metadata-only documents

Stop the 3s fallback from duplicating text documents on slow sync

Fix missing truncation on sidebar category headers when sidebar is narrow

Make the sticky search band transparent so only the pill occludes

Redesign document search as a sticky pill inside the scroll container

Move read-only banners below the toolbar in DocumentEditor

Targeted peer-update handling and Yjs-aware autosave in document sync

Signal unloadable Yjs snapshots to clients; show local copy read-only instead of silently reseeding

Fix collaborative cursor rendering: flicker under concurrent typing and invisibility in wrapped documents

Persist Yjs documents to disk with AES-256-GCM encryption at rest

Gate Yjs debug logging, scope broadcasts to document rooms, evict idle docs

Remove unused DocumentsPage.backup.jsx

Preserve cloudDocumentId on received cloud documents so live Yjs sync engages

Fix cloud-doc editor: engage live Yjs sync on upload and keep gutter line numbers live

Remove per-keystroke overhead from the document editor typing path

### [TASKS]

Break down TaskWarrior export log by task status

Show and clean orphaned cached tasks on the Tasks page

Close .env injection, log leaks, token perms and task argv gaps (L1-L8)

Replace native confirm() in task pages and query/template sidebars

Replace native dialogs in TaskWarrior instance management

Open TaskWarrior download link in the external browser

Fix silent no-op when deleting a task via /api/taskwarrior/update

Fix purge-deleted using the wrong TaskWarrior verb; add tests for both fixes

Add timeouts to custom AI requests and batch TaskWarrior purge

### [KANBAN]

Auto-save and resume Sentence Builder board state

Dim Sentence Builder bank words once placed on the board

Fix silent data loss on shared Kanban boards (id collision + resurrection)

Deduplicate UUID v4 generator into shared util; add DEBUG_LOGGING gate for noisy logs

### [WORKFLOWS]

Replace node-forge in the CSR generator with WebCrypto and pkijs

Stop marquee node selection from also text-selecting node content

Fix node palette scroll overshoot and persist category collapse state

Fix parallel execution live-updates, add node layer ordering and edge direction arrows

Refactor Workflow Page graph UX, fix node-drag vs text-select bug

Block forged sync ownership and sandbox workflow transform code

Pin .nvmrc to exact Node 24.18.0

Restore Fast Refresh eligibility for component files

Replace native dialogs in workflow components

### [CALENDAR]

Add middle-click tab close to Calendar and Tools pages

### [JIRA]

Open JIRA token settings link in the external browser

Lazy-load page components to split the renderer bundle

### [AI]

Fix RAG retrieval quality and dataset chat streaming bugs

Prevent shell injection in SSH AI chat via base64 message transport

Port the Documents-sidebar sticky-pill search to AI Chat conversations

Remove SSH chat debug timing logs added for the pool hang diagnosis

Fix indefinite hang when SSH AI command template is saved blank

Add timing/progress debug logs to AI Chat SSH pipeline

Fix AI-chat SSH read timeouts and paramiko TripleDES warning

Make AI-chat SSH failures diagnosable and pooled-connection reuse robust

Memoize per-message markdown rendering in AI chat

Split backend/app.py into feature modules with a shared extensions kernel

### [DIAGNOSTICS]

Render sosreport log viewer when no journal or timestamps are available

Inline Red Hat fonts in diagnostics srcdoc frame

Skip unreadable log files in Log Viewer instead of failing load_tab

Fix diagnostics iframe showing its own scrollbar during load

Add pagination to CPU/Memory Accounting tabs, fix load-time layout jitter

Fix invisible current-page highlighting in diagnostics pagination

Fix diagnostics iframe not shrinking after content size decreases

Fix crash on SAR tabs with no CPU/disk/memory/network data

Fix 401 Unauthorized on Log Viewer/haproxy backend calls in diagnostics iframe

Fix dark theme readability of Services tab memory/task bar labels

Close unclosed &lt;script> tag in PCI devices diagnostics template

Fix Chart.js and malformed-template errors in diagnostics iframe

Fix diagnostics iframe CSS not loading in packaged builds

Sandbox DiagnosticsPage script execution to fix critical XSS

Fix 401 Unauthorized on sosreport log viewer and haproxy tabs

Resolve must-gather image dir for any registry via one shared helper

Deduplicate window-opener IPC handlers and getMachineId wrappers; remove dead backup files

### [TEAM]

Gate first-time device enrollment behind a shared secret (H4)

Harden renderer, Electron shell, SSH route and central server (H1-H5)

Fix compiler-critical react-hooks violations across seven files

Mark game players disconnected on every exit path, not just app auth

Expire abandoned games by disconnect duration, not game age

Replace native dialogs in game modes

Harden central-p2p-server against malformed Yjs messages crashing it

Sweep stale PyInstaller onefile temp dirs in run.sh; drop tracked central-p2p-server.tar.gz

Add getDocumentsMetadata() to avoid loading full content for document lists

Stop re-broadcasting full grid/quiz state on every timer tick

Split central-p2p-server/server.js into feature modules

Add per-client secret auth to central-p2p-server (fix machine_id spoofing)

### [SECURITY]

Override lodash-es to 4.18.1 to fix npm audit advisories

Harden Offline Mode after review; shorten settings description

Fix joi and js-yaml npm audit vulnerabilities

Close SSRF, injection, traversal, session and fan-out gaps (M1-M8)

Fix XSS and injection vulnerabilities found in security audit

Fix all 15 npm audit vulnerabilities (1 low, 1 moderate, 13 high)

Reuse SSH connections across workflow-node commands (ControlMaster)

Add shared-secret auth token to close unauthenticated local backend

### [SETTINGS]

Add Offline Mode (default on) blocking all outbound connections

Declutter the General settings tab

Restyle debug status bar as a bottom-right corner pill

Change first-run default UI zoom from 0.75 to 0.9

Add persisted UI Scale (zoom) control to Settings > General

### [UI]

Square off GTFOBins chips, always show Function edit/delete

Add page layout directives to PDF export: pagebreak, blankpage, centerpage

Replace hardcoded example IP with a generic placeholder in run scripts

Show upload confirmation preview in Media Library Upload tab

Unify active-item color in the utility More menu dropdown

Fix context menus rendering far from the cursor/button

Fix off-screen context menus in CompactSidebar

Make the sidebar visibility toggle truly global

Add sidebar toggle button and fix two CompactSidebar UI bugs

Lift CompactSidebar nav rail to z-40 so its flyouts clear sticky page content

Render confirmation dialogs above always-on-top floating widgets

Fix dark-theme contrast in ConfirmationModal's typed-confirmation input

Require typed confirmation phrase before wiping the database

Add tool search to ToolsSidebar using the sticky-pill sidebar pattern

Load quicktype target languages on demand in JsonToInterfaceTool

### [DESKTOP]

Remove auto-update, GitLab release links and CI configs

Enable webSecurity and proxy workflow HTTP requests through main process

Collapse File menu database items into a Database submenu

Add toggleable debug status bar (FPS, CPU, memory) to every window

Fix ui-settings.json writes to merge instead of clobbering the file

Switch packaged backend from PyInstaller onefile to onedir

Use socketio.run() in the packaged backend entrypoint

Ignore macOS AppleDouble (._*) resource-fork files

Add macOS support and port-in-use guard to run1.sh

Add macOS support and port-in-use guard to run2.sh; respect PORT env in backend/app.py

Scope self-signed certificate allowance to the configured central server

Remove dead firewall toggle IPC handlers (shell injection surface)

### [DEPLOY]

Pin backend build to Homebrew Python 3.13

Widen supply-chain cooldown window from 2 to 7 days

Fix npm audit vulnerabilities, upgrade build venv pip, add pip cooldown

Pin Containerfile to exact Node 24.18.0

Fix infinite "Image not found" spam and width=px parsing

Fix rootless-podman EACCES on clients.json and move server state out of the checkout

Wire Yjs encryption key + persistent data volume into deploy-podman.sh; remove unused local/systemd deployment scripts

Fix container image missing the modules split out of server.js

Fix Flask debug mode, sshpass argv exposure, and SSH host-key TOFU

### [TESTS]

Add reusable Linux container toolkit under tests/linux

Fix rebuild-test.sh backend build success check for onedir output

Fix two stale tests broken by the XSS/injection security audit

Extend diagnostics test driver: height-report recording, scrollbar/inner-scroll probes, Log Viewer helpers

Save reusable Playwright driver for live DiagnosticsPage testing

Fix npm audit vulnerabilities (7: 1 moderate, 6 high)

Force plain-text logs in yjs eviction test's spawned server

Add promise-based useConfirmation hook with modal interaction tests

Add tests/run-all.sh to run the whole test suite in one command

### [MISC]

Rebuild What's New on FloatingWindow and make releases local-only

Bump locked dependency versions

Bump transitive undici to fix GHSA-3wwx-pv8p-q78v

Show inherit targets on GTFOBins Inherit function chips

Make suid/capabilities context extras editable, show suid override

Polish Executables table: drop count column, search code too

Replace Functions/Contexts tables with pill pickers

Drop bundled GTFOBins dataset now that IndexedDB is seeded

Fix pagebreak/blankpage/centerpage landing position drifting downward

Add npm min-release-age supply-chain protection

Refactor Media Library: usage tracking, tags, filters, bulk delete

Export ZIP: per-category images/ folder instead of shared _media/, sanitize entry names

Sanitize spaces from Media Library filenames on upload

Make Sentence Builder group boundary box draggable

Support optional width sizing for Media Library attachment images

Add Sentence Builder tool

Fix unclamped DatePicker/DateTimePicker and add precise sizing

Show mapped plaintext letter in Substitution Cipher frequency list

Fix Substitution Cipher Reset Key to fully clear the grid

Enhance Substitution Cipher Key grid: shift badge and sorting

Add Caesar, Affine, and XOR cipher tools

Revert "Add Multi Decoder tool"

Add Multi Decoder tool

Fix white-on-white key input in Substitution Cipher tool

Add Substitution Cipher tool

Add Binary to String tool

Add Histogram and Morse Code tools

Prune stale optional lockfile entries

Clear the remaining mechanical lint rules - repo is now ESLint-clean

Delete remaining dead code flagged by no-unused-vars (267 -> 0)

Drop unused imports and unused catch bindings repo-wide

Finish react-hooks cleanup: all 210 compiler-lint findings resolved

Clear react-hooks refs long tail and first half of set-state-in-effect

Resolve react-hooks refs/immutability errors in twelve more files

Remove dead handlers and stale setter calls that referenced missing state

Scope ESLint globals correctly and exclude build artifacts

Accept legacy positional addNotification(message, type) calls

Debounce the command palette search trigger

Lazy-load tool components so ToolsPage stops bundling all 41 tools

Ignore .claude directory in eslint config to fix 8-minute lint runs

Add new backend modules to PyInstaller hiddenimports

Check for existing process on backend port before launching


## What's New in v2.5.5

_2026-07-26_

### [TEAM] Quiz Improvements

Added new Quiz game mode Grid.

Refactor the code for Quiz.

### [SETTINGS] Offline Mode

New Offline Mode switch in Settings > General, ON by default. While it is on the application makes no outbound network connections at all: Cloud Sync, Jira, Google Calendar, remote AI providers, URL fetching, WHOIS, update checks and workflow REST API / SSH nodes are refused with a clear message. Only connections to this machine (the local backend, a local Ollama) are allowed; links still open in your system browser.

The switch is enforced centrally in the desktop shell and the local backend, not just per feature, and a small cloud-off icon in the bottom-right corner (next to the FPS counter when that is enabled) shows when it is active. Turn it off in Settings to re-enable sync and the other network features; it applies immediately, no restart needed.

Fonts and the Diagnostics charts are now bundled with the app instead of being loaded from a CDN, so they work with Offline Mode on.


## What's New in v2.5.4

### [TEAM] AI Quiz

You can now upload documentation files to generate quiz questions.

Added optional topic field for "From URL" and "From File" modes. When generating questions from large documents or URLs, you can now specify a specific topic to focus on (e.g., "Installation", "Networking").

The AI will analyze your uploaded document or URL and create technical questions based on the actual content, perfect for testing knowledge on specific documentation or training materials.


## What's New in v2.5.3

### [DOCUMENTS] Sample Templates Added

Added sample templates to several tools to help you get started quickly.

Click the "Samples" button to load pre-configured examples and see how each tool works. Samples include common patterns for regex validation, JSON structures, SQL queries, and more.


## What's New in v2.5.2

### [DOCUMENTS] Documents Changes

Improved document creation workflow to be category-aware.

When creating a new document using the "Add New" button, it will now be created in the same category as the currently active document. If no document is selected, it defaults to the General category.

### [MISC] New Tools Added

Added three new tools to enhance your productivity:

IPv4 Subnet Calculator - Calculate subnet mask, network address, broadcast address, first/last host, total/usable hosts, IP class, and binary representation for IPv4 networks.

IPv6 Subnet Calculator - Calculate network address, first/last address, address type (Global Unicast, Link-Local, etc.), and binary representation for IPv6 networks. Supports both compressed and expanded IPv6 formats.

Cron Parser - Parse and understand cron expressions with human-readable descriptions, field breakdowns, and next execution times. Includes common examples and format help.

### [MISC] Timer Tools Enhancement

Added pause and resume functionality to Stopwatch and Countdown Timer tools.

You can now pause either tool mid-run and resume from where you left off, making it easier to manage timing tasks without losing your progress.


## What's New in v2.5.1

### [DESKTOP] Think Out of the Box

Added the ability to open Tools, Diagnostics, and Search pages in separate external windows.

Right-click on the Tools, Diagnostics, or Search icon in the sidebar and select "Open in External Window" to work with these pages independently while keeping the main window focused on Documents or other tasks.


## What's New in v2.5.0

### [CALENDAR] Calendar Sync Fixes

Fixed calendar sync to properly remove events deleted from Google Calendar.

Fixed all-day events appearing on wrong day due to timezone handling.

Calendar sync now only updates events within the viewed time range, preserving cached events from other months.

### [MISC] Tooling Around

Added new Tools page with 38+ developer utilities organized into 8 categories:

Calculate: Hash Calculator (MD5, SHA1, SHA256, SHA384, SHA512), SLA Calculator

Conversion: Base64, Color Converter, CSV/JSON, HTML to Markdown, JSON/YAML, XML to JSON, Number Base Converter, String Utilities, Time Format Converter

Encode/Decode: Backslash Escape, HTML Entities, JWT Decoder, URL Encoder/Decoder

Format: CSS, HTML, JSON, SQL Formatters

Generate: Barcode, CSR, JSON to TypeScript Interface, Lorem Ipsum, QR Code, UUID

Miscellaneous: Countdown Timer, Markdown Preview, Stopwatch, String Analyzer, Text Diff, URL Exploder

Networking: WHOIS Lookup

Validate: IBAN Validator, Regex Validator


## What's New in v2.4.21

### [DOCUMENTS] Document Editor

Shows IndexedDB content while Yjs is loading.

Update textarea when server content loads.


## What's New in v2.4.20

### [TEAM] Quiz-ed the Bugs!

Corrected "Correct Answer" not showing to all players when everyone answered.

Fixed Duplicate Quiz Invites.


## What's New in v2.4.19

### [DIAGNOSTICS] Log View-er

Filter logs within selected severity or process for more precise diagnostics. The new filters work seamlessly together to help you find exactly what you need.

Access from Diagnostics → sosreport → Log Viewer.

### [TEAM] Challenge your friends!

We have added cross-platform support for Quiz! Challenge your friends by sharing the link accessible from Web Browser.

Access from Quiz → Select Topic → Create a Lobby → Share Link (Web).

### [UI] Make it your own!

Customize your Jacarium sidebar with beautiful themes including Magma, Nebula, Vulkan, Sunset, and Aurora.

Access them from Application Settings → Theme Settings → Color Scheme to transform your sidebar with vibrant colour.
