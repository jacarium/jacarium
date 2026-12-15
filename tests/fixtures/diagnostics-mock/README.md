# Mock sosreport and must-gather for the Diagnostics page

Fully SYNTHETIC reports for trying every Diagnostics panel by hand. Nothing in
them comes from a real system: host `web-01.example.test`, cluster
`demo.example.test`, namespaces `demo-app` / `payments-demo`, RFC 5737 and
RFC 1918 documentation addresses (192.0.2.x, 198.51.100.x, 203.0.113.x,
10.0.0.x), `example-*` services and `quay.io/example-org/*` images, invented
IDs. Only the file *layout* is real: the sos project's for the sosreport and
openshift/must-gather's for the must-gather, because that is what
`backend/parsers/sosreport/*` and `backend/parsers/mustgather/*` read.

Nothing generated is committed. `generate.py` writes to `out/` (git-ignored);
rerun it any time.

## Generate

```sh
python3 tests/fixtures/diagnostics-mock/generate.py             # ~2 s, standard library only
python3 tests/fixtures/diagnostics-mock/generate.py --large     # + a 50k-line-journal sosreport
python3 tests/fixtures/diagnostics-mock/generate.py --anomalies # + the Log Collection Histogram's planted reports
python3 tests/fixtures/diagnostics-mock/generate.py --copy-to ~/Downloads   # also copy the trees where the page looks by default
```

Output in `tests/fixtures/diagnostics-mock/out/`:

| Path | What it is |
| --- | --- |
| `sosreport-web-01-2026-10-13-abcdef/` | extracted sosreport (724 files) - this is what the app opens |
| `sosreport-web-01-2026-10-13-abcdef.tar.xz` | the same tree archived like `sos report` does (140 KiB) |
| `sosreport-ip-192-0-2-46-master-cluster-example-master-2026-10-01-abcdefg/` | manifest-only sosreport: an OpenShift master-like `sos report` run (59 plugins, `ebpf` failing 383 commands, `networking` with 1,875) for Sos Report > Blame |
| `sosreport-old-01-2026-10-01-oldfmt/` | manifest-only sosreport from an older sos (no per-plugin timings): the Blame tab's empty state |
| `must-gather.local.1234567890/` | extracted must-gather (218 files, incl. host_service_logs/, network_logs/ and the API audit logs under audit_logs/ for the Audit and Log Collection tabs) |
| `must-gather.local.1234567890.tar.gz` | the same tree archived (51 KiB) |
| `sosreport-web-02-2026-10-13-bigjrnl[.tar.xz]` | `--large` only: same host story, ~50 000 journal lines (587 KiB archive) for Log Viewer performance |
| `sosreport-node-01-2026-10-12-anomaly/` | `--anomalies` only: one day of journal (`node-01.example.test`, ~110 000 lines) with six planted anomalies for Log Collection > Histogram (below) |
| `sosreport-node-01-2026-10-12-flat/` | `--anomalies` only: the same routine traffic with nothing planted - the Histogram finds no anomaly |
| `must-gather.local.1111111111/` | `--anomalies` only: 12 container logs (CRI format) and a node journal with a new error, an expired certificate and a crash loop's previous log |
| `sosreport-node-01-2026-10-12-anomaly-<N>d/` | `--anomalies --days N` (N > 1) only: N days of journal at 20 lines a minute, the anomalies planted on the first day - the Histogram's multi-day time axis |

Deterministic: fixed seed, fixed timestamps, fixed archive metadata, so a
rerun produces byte-identical files.

## Load them in the Diagnostics page

The page does not upload or extract archives. It browses a folder for
sub-directories whose names contain `sosreport`, `must-gather` or start with
`inspect`, and opens one. So point it at the extracted directories:

**Desktop app (Electron) and the browser build (`npm run dev` / dev server)**

1. Generate (above). Either run with `--copy-to ~/Downloads` or remember the
   `out/` path printed by the generator.
2. Open **Diagnostics** in the sidebar. The empty state scans `Downloads` and
   lists what it finds. If you used `--copy-to ~/Downloads`, both mocks are
   already in the list.
3. Otherwise click **Browse different location**, paste the absolute path of
   the output folder (`<repo>/tests/fixtures/diagnostics-mock/out`, `~` is
   accepted) and confirm. The list now shows
   `sosreport-web-01-2026-10-13-abcdef` (badge `sosreport`) and
   `must-gather.local.1234567890` (badge `mustgather`).
4. Click a report card. The first tab (System / Cluster) loads; the inner
   sidebar lists the other panels (click a header to expand its sub-tabs).
   The **Load different report** link under the report name in that sidebar
   goes back to the list to open the other mock.

**Container / home server** (`JACARIUM_REPORTS_ROOT`, `/data/reports`): copy
the two directories (or extract the archives) into the mounted reports volume
on the host, then in Diagnostics browse to `/data/reports` (with accounts, the
account's own `~/reports` is also browsable). Archives must be extracted there:
`tar -xJf sosreport-web-01-2026-10-13-abcdef.tar.xz` and
`tar -xzf must-gather.local.1234567890.tar.gz`.

## Verify against the real parsers (no app needed)

```sh
backend/venv/bin/python tests/fixtures/diagnostics-mock/verify.py           # 261 checks
backend/venv/bin/python tests/fixtures/diagnostics-mock/verify.py --large   # + walks the large sosreport, times the journal stream
```

`verify.py` wraps `backend/log_viewer.py` (the blueprint the page calls) in a
Flask test client, lists the folder with `/list_reports`, then for every
tab/sub-tab calls `/get_tab_data` and `/load_tab` (the real Jinja templates)
and asserts each planted finding below is in the parsed data. It also streams
the journal through `/parse_log_viewer_stream` the way the Log Viewer does.
It is deliberately not a `*.test.*` file (it needs `out/`), so `run-all.sh`
does not pick it up. Two tabs fail because of the parsers, not the mocks; they
are listed as `known` (see the end of this file).

## What is in the sosreport (`web-01`, RHEL 9.4, 8 CPUs, 32 GB, VM)

Collected Mon 2026-10-12 14:30 UTC; the journal runs Fri 2026-10-09 00:00 to
2026-10-12 14:29 (about 3 100 lines). Files: `uptime`, `hostname`, `uname`,
`df`, `installed-rpms` (46 packages with versions), `etc/{os-release,
redhat-release, hostname, fstab, hosts, resolv.conf, chrony.conf,
selinux/config, sysconfig/sysstat}`, `proc/{meminfo, cmdline, mounts, version,
sys/kernel/tainted, <pid>/cgroup}`, `sys/fs/cgroup/{cpu,cpuacct,memory,cpuset}`
(v1), `sys/kernel/debug/sched/debug`, `sys/devices/system/cpu/cpuN/{cpuidle,
cpufreq}`, `sos_commands/{host,processor,memory,process,selinux,systemd,
kernel,hardware,lvm2,filesys,block,networking,firewalld,chrony,dnf,rpm,date,
logs}/...`, `var/log/sa/sar{10,11,12}`, `var/log/{audit/audit.log, dnf.log,
rhsm/rhsm.log, example-app/app.log, messages, secure, httpd/error_log}`,
`sos_reports/manifest.json`.

### Planted findings - checklist

| Panel | What to look for |
| --- | --- |
| System | load average **18.42 / 15.07 / 9.88** on 8 CPUs; 32 000 MB total, only ~2.4 GB available, swap nearly full; kernel 5.14.0-427.13.1.el9_4, VM (kvm) on "Example Systems ExampleServer X1" |
| System > Processes | `example-worker` pid **4311** at **88.6 % CPU / 61.2 % MEM**, state `Dl`, 20 GB RSS, with 6 threads (ps -m rows); pid 4312 at 42 %; `ps auxZww` tab with SELinux labels (`httpd_t`, `init_t`, `unconfined_t`) |
| System > Open Files | `lsof` of the 22 processes (1 477 open files; 120 task lines of pid 4311's threads left out): `example-worker` pid **4311** holds **983 of its 1024 descriptors** (BAD, `proc/4311/limits`), two **deleted logs still open** (`worker payments.log.1` 6.0 GiB, `worker-trace.log` 700 MiB: 6.7 GiB held on disk, WARN) and a deleted memfd (256 MiB, memory); users named through `etc/passwd`. Try: search `access_log` (the four httpd), `Deleted only`, a click on a bar or on a process in Top processes |
| System > Open Files > File watchers (inotify) | the third view: **115 watchers (inotify instances)** in 5 processes; `apache` at **105 of 128** (`fs.inotify.max_user_instances`, WARN: `example-cgi` pid 5123); the limits from `sos_commands/kernel/sysctl_-a` (`max_user_watches` **8192**, configured in `etc/sysctl.d/90-example.conf`); about **7 702 watches** in the kernel (`proc/slabinfo`, 94% of the limit, WARN); three journal messages of a limit that was hit (two ENOSPC, one EMFILE; the backup's full disk is not one). The view opens with four status cards in a row, each with its badge (watches in use, whole system, estimated: 7,702 of 8,192; watchers: apache 105 of 128; limit messages in the logs: 3; max_user_watches: 8,192, WARN as the watches in use, by the use of the report's own value and not by the kernel's default); the hint on the first card's label is the command that counts the watches per process on the live system |
| System > PCI Devices | 11 virtio/example devices grouped by class and vendor `1ab8` |
| System > System Information (dmidecode) | PSU2 `Status: Present, Non-Critical`, `Plugged: No` (WARN); chassis "Power Supply State: Warning"; 2 of 4 DIMM slots populated (2x16 GB DDR4); boot status OK |
| System > Scheduler Debug | 8 CPUs; `example-worker` is the running task (`>R`) on **cpu#3** and **cpu#5** with wait time 0.5-9 s (high-wait list), `nr_uninterruptible 1` on cpu#3 |
| System > Services | **`example-backup.service` failed** (exit-code 28, "no space left on device", journal excerpt in the unit block); **`example-worker.service` Tasks 4600 (limit: 5000)** = 92 % (red task bar); `example-metrics.service` inactive; 25 units total; a stripped "Unit example-legacy.service could not be found." line |
| System > Scheduled Jobs | **29 rows**, the jobs Security > Scheduled Jobs judges, as a plain list: 14 cron (the system crontab, `cron.d`, the scripts of `cron.{hourly,daily,weekly}`, the crontabs of `root`, `user` and `apache`, the job only `var/log/cron` knows), 3 anacron, 2 at, 10 timers. No check, verdict or severity. The command line is whole (as on System > Processes: the password-looking value is shown here). A row opens to what is known of the job and the text it was read from, as written (a cron job's line, a timer's unit file and the file of the unit it activates, a script), with the runs in the cron log (`etc/cron.d/sysupdate:2` ran 14 times). Findings, all Info: 29 jobs listed, what 3 jobs run is not in the report (`at job 3`, `at job 7`, `example-orphan.timer`). Try: the Kind and Runs as selects, sort by Next run, the link "System > Scheduled Jobs" in a job's detail on the Security page |
| System > Package Changes | `dnf history` (63 transactions: 56 of the first day's provisioning, more than one page of the table, then the 7 that tell the story), `var/log/dnf.rpm.log` and `installed-rpms`: **`example-worker` upgraded to 3.2.1 at 13:40**, 50 minutes before the report; kernel 5.14.0-427.40.1 **installed on Oct 11 and not booted**; transaction 60 ended with an error code. Quiet variant: no change in the week before the report. Transaction 59's command line is 162 characters: `dnf history` (every line exactly 80 characters, as sos collects it without a terminal) cuts it at the 25 characters that leaves the column, as it cuts transaction 60's; `dnf history info 59` (`sos_commands/dnf/dnf_history_info_<id>`, one per transaction, as `-k dnf.history-info` collects them) has it whole, and the page shows it whole. |
| System > Command Line | **138 rows**, every command the logs hold, newest first: 115 of cron (the journal's and `var/log/cron`'s, a line in both listed once), 13 of sudo (the four of `var/log/secure` and one administrator's morning in the journal: as `root` and as `exuser03`, a long one in two lines, one `command not allowed`), 3 of su, 2 of pkexec (one not authorized), 3 audit records journald kept (a `USER_CMD` with no sudo line - the one sudo's own line gives is not listed twice - an `EXECVE` with its `SYSCALL` and `CWD` records, the kernel's `audit: type=1309` form) and 2 transient units of systemd-run. **Two sudo command lines carry `EXAMPLE-not-a-real-password-91c2`** (`mysql -p...`, `curl -u user:... ?token=...`): the page shows `<redacted>` and never the value. The quiet report has cron's commands alone. |
| System > Subscription & Repos | registered (an invented identity), **Overall Status: Invalid**, the release **pinned to 9.4** with the EUS repository disabled, `insights-client` not registered; 5 repositories of `redhat.repo` and `example-tools.repo`, 3 enabled. Quiet variant: Current, no pin, Insights registered |
| System > C States | driver `intel_idle`, governor `menu`, states POLL/C1/C1E/C6; cpu3 and cpu5 at 2.4 GHz max (busy), the others clocked down |
| OpenStack, HAProxy, Pacemaker | not an OpenStack node: render "N/A" / empty cleanly; DPDK shows "DPDK data not available in this report" |
| Disk > Logical Volume Management | VGs `rhel` and `data`; **thin pool `data/pool00` Data% 91.50** (red), `uploads` thin LV 73.2 % (yellow) |
| Disk > Disk Usage | **`/var` 94 %** (red bar), `/` 73 % (yellow), NFS `198.51.100.40:/exports/backup` on `/mnt/backup` **100 %** (the reason the backup failed), `/boot` 31 % |
| Disk > Multipath | `multipath -ll`: **`mpatha` degraded**, 2 of its 4 paths failed (`sdf` failed / faulty / offline, `sdh` failed / faulty), `mpathb` healthy; two `Failing path` lines at the end of `dmesg`; `etc/multipath.conf`. Quiet variant: an empty `multipath -ll` - multipath is not in use, said at Info level |
| Control Groups > CPU Accounting | cgroup v1; `system.slice/example-worker.service` has a **CFS quota 600000/100000 (6 cores)**, 3 processes; httpd/php-fpm unlimited |
| Control Groups > Memory Accounting | **`example-worker.service` at ~97 % of its 24 GiB limit** (25.0 GB used); free -m summary |
| Network > Interface Statistics | `eth1` (MTU 9000, storage net) **48 213 RX errors / 1 203 456 RX dropped**; `eth2` state **DOWN**; `eth0` 12 dropped |
| Network > Network Configuration | `bond0` active-backup over `eth3` (primary, **link down, 3 failures**) and `eth4` (**active: failed over**), MTU 9000, the uplink of the OVS bridge **`br-ex`** (internal port 203.0.113.46/24, patch to `br-int`); `bond1` **802.3ad** over `eth5`/`eth6` (aggregator 2, partner 02:00:00:bb:00:01) with a profile for a port **`eth7` that is no slave** (bad); `bond0.100` a VLAN member of the Linux bridge `br0`; `eth5`'s profile says **MTU 9000, running 1500**; profile `ovs-port-eth2` puts `eth2` under br-ex, **running standalone**; 18 NetworkManager profiles from the `nmcli con show id` dumps + a keyfile (`Wi-Fi lab`, its PSK **masked**) + `ifcfg-eth1`, with the OpenShift OVS pattern on bond0 (`bond0` is the **ovs-port** profile under br-ex, `ovs-if-bond0` the bond-type profile attached to it with controller / master `bond0` and port-type ovs-port, `bond0-legacy` the original bond profile, **inactive**) - **no** "bond0 is not a slave" finding; the lists `nmcli con`, `nmcli -f all con`, `nmcli con show --active` / `nmcli connection show --active` (Wi-Fi lab and bond0-legacy inactive); `nmcli general status` / `dev status` / `dev show` as collected; `NetworkManager --print-config` (INI, a `wifi-sec.psk` **masked**) and `journalctl --no-pager --unit NetworkManager` (39 synthetic lines) under "Other NetworkManager files" |
| Network > Connections | `ss -peaonmi` (and the same sockets as `netstat -W -neopa`): **271 internet sockets**, 5 unix/netlink. **60 CLOSE_WAIT** held by `example-worker` and **55 SYN_RECV** on 443 (WARN each); **120 connections from 203.0.113.200** (WARN); `bash` pid 8802 connected to **203.0.113.66:4444**, `kdevtmpfsi` to port 3333, `example-cruncher` to **203.0.113.140:14444** and to port 5555, `example-worker` to port 3333 and to 4444 on the private 10.0.0.20 (WARN, 6 connections to ports malware is known for; this page does not tell a private peer apart, Security > Processes & Persistence P14 does); `example-worker` to ports 7001, 8444 and 9999 (INFO, uncommon); telnet 23/tcp, tftp 69/udp and redis 6379/tcp **listening on every interface** (WARN, linked to Security > Firewall & Exposure); four charts (by state, top processes, top remote addresses, listening ports) |
| Security (group) | **77 of 79 checks violated**, 2 passed (P4, a deleted executable, and F1, no firewall at all, are not planted), none unjudged; a card per page; what a sosreport cannot show |
| Security > Logins & Accounts | `var/log/secure`: **240 failed logins from 203.0.113.99** followed by an accepted password for `svcuser` and `root` (L1, L2, L3); a second address, 198.51.100.23, is over the limit too; `toor` with **UID 0** (L4); `svcuser` (UID 990) with a shell (L5); `useradd` of `toor` and `backup`, `svcuser` added to `wheel` (L6); `NOPASSWD: ALL` for `deploy` and `svcuser` (L7); `backup` with an empty password field (L8); a login from `2001:db8:feed::99` (L9); `apache` refused by sudo three times (L10). L6 has a second source, the account records of the audit log: `toor`, `backup` and `wheel` are one line each with what both logs say, the removed `olduser` is the audit log's alone. Brute force beyond one address: `deploy` with **33 failures from 9 addresses** that each stay under L1's 20 (L11); **198.51.100.150 tried 14 names** once each (L12, the names are not shown); `deploy` **locked by pam_faillock** - `sos_commands/pam/faillock` against `deny = 3` and the log's line; root's five failures do not lock it (L13); 40 SASL failures to Postfix and 36 to Dovecot in `var/log/maillog`, 30 to cockpit and 26 to vsftpd in `var/log/secure`, 46 answers 401 and 3 answers 403 in one minute to 203.0.113.34 in `ssl_access_log` (L14). In both variants and never listed: 192.0.2.78, a person who mistypes on SSH, cockpit and IMAP |
| Security > SSH & Authentication | no `sshd -T` in this report: the files are read. `PermitRootLogin yes` from `sshd_config.d/01-permitrootlogin.conf` (S1), `PermitEmptyPasswords yes` (S2), passwords accepted (S3), X11 forwarding (S4), CBC ciphers, MD5/SHA-1 MACs and a group1 key exchange (S5), `Protocol 2,1` (S6), `IgnoreRhosts no` / `PermitUserEnvironment yes` (S7); crypto policy **LEGACY:SHA1:EXAMPLE-COMPAT** (S8, Medium: LEGACY, the packaged `SHA1` subpolicy, and the host's own `EXAMPLE-COMPAT`, whose `.pmod` file turns TLS 1.1 and 1024-bit RSA back on), FIPS off (S9, Info); `nullok` in four PAM lines (S10), no `pam_faillock` (S11), `pam_permit.so` as sufficient and a module from `/var/tmp` (S12); the `KexAlgorithms` line names **no post-quantum key exchange** (S13, Low: readiness, with what OpenSSH 8.7 of the package list could offer); `ssh-rsa` and `ssh-dss` in `HostKeyAlgorithms`, `ssh-rsa` and its certificate in `PubkeyAcceptedAlgorithms`, `ssh-rsa` in `CASignatureAlgorithms` with a trusted CA, and a `HostKey /etc/ssh/ssh_host_dsa_key` line (**S14**, Medium: SHA-1 and DSA signatures). Quiet variant: policy `FIPS` (S8 passes); `sshd -T` offers `sntrup761x25519-sha512@openssh.com` and S13 passes (a simplification: a real RHEL 9 in FIPS mode cannot offer it), its signature lists hold SHA-2 names only and its host keys are RSA and ECDSA (S14 passes) |
| Security > Processes & Persistence | nine planted processes in `ps`: `/tmp/.cache/kdevtmpfsi` (a miner with a pool URL), `/dev/shm/.s/agent.py`, `bash -i` to `/dev/tcp/203.0.113.66/4444`, `nc -e`, a `[kworker/3:1H]` that is not a kernel thread (P1, P2, P3, P5); two units started from `/tmp` and `/dev/shm` and the service of a planted timer (P7; the cron jobs, the old P6, are J1 of Scheduled Jobs); `LD_PRELOAD` and `etc/ld.so.preload` (P8); `rc.local` (P9); taint flags O and E with the unsigned `example_fastpath` (P10); `rpm -Va`: `/usr/bin/ps`, `/usr/sbin/sshd` and `pam_unix.so` differ from their packages (P11); an unsigned package (P12); `kernel.randomize_va_space = 0` (P13). **P14** (Medium), outgoing connections to a mining pool's port: `kdevtmpfsi` (from `/tmp`) to 198.51.100.77:3333 and `example-cruncher` (no package owns it) to 203.0.113.140:14444 - the two that make it Medium - `example-cruncher` to 203.0.113.141:5555 (a port ordinary software uses too: listed only because of the program) and the packaged `example-worker` to 198.51.100.88:3333 (Low on its own); **not** listed, and the note counts them: `example-worker` to 198.51.100.89:9999 and `bash` to 4444 (a shared port, the program packaged or not known), the peer on the private `10.0.0.20:4444`; never counted: the socket listening on 127.0.0.1:5555 and the web client 203.0.113.76 whose own port is 3333. The documentation ranges count as public addresses. **P15** (Low), a program from no package at 80 % of a CPU or more over its life: `/srv/example/bin/example-cruncher` (187 %) and `/opt/example/bin/example-solver` (93 %; under `/opt`, so only sos's `pids_to_packages.json` says no package owns it); **not** listed: the packaged `example-worker` at 88.6 %, `example-cc1` at 99 % with four seconds of CPU time, `example-render` (no path in `ps`). Quiet variant: both pass. A password-looking value (`PLANTED-not-a-real-secret-...`) sits in a command line, a cron job and a URL: **it must appear on no Security page** (System > Processes and System > Scheduled Jobs show command lines whole); `ps alxwww` with the parent of every process: `sh` and, through it, `curl` under an httpd worker, `ncat` under a php-fpm pool process, `bash` under a PostgreSQL backend and - Medium - `sh` under a JVM (P16; the piped-log shell of the parent httpd and the shell of PostgreSQL's archiver are counted, not listed; nginx workers, the php-fpm pool and a JVM under a JVM are in both variants); `curl` to webhook.site, `ngrok http` and `ssh -R` to serveo.net (P17; `cloudflared tunnel run` is not listed); `nuclei`, impacket's `secretsdump.py` and `nxc` (P2; the Python `httpx` command is not a tool) |
| Security > Scheduled Jobs | **31 rows**, one per job of every place one is scheduled: `etc/crontab`, `etc/cron.d`, the scripts of `etc/cron.{hourly,daily,weekly}`, `etc/anacrontab` (3), the crontabs of `root`, `user` and `apache` under `var/spool/cron`, a job only `var/log/cron` knows (ran three times, in no table), `atq` (2), ten timers (`/usr/lib`, `/etc`, `/etc/systemd/user`, a transient `run-r7c21a9d04e.timer`) with next / last run from `systemctl list-timers --all`, and the rows `cron access` / `at access`. The program is shown, never the command line. J1: the jobs that download, decode or run from `/var/tmp` - in cron.d, a cron.hourly script, root's crontab, the cron log, the service of `cache-refresh.timer` and of the transient timer (8); J2: `apache`'s crontab; J3: root runs `/srv/deploy/bin/release.sh`; J4: two at jobs (what they run is not in a sosreport); J5 / J6: `cron.deny` / `at.deny` without an allow file; J7: `example-orphan.timer` activates a unit that does not exist; J8: five timers no package ships (Info); J9: `rpm -Va` on `/etc/anacrontab` and `/etc/cron.daily/logrotate`; J10: `example-backup.service` is mode 0666 in the listing of `/lib/systemd`. Try: the Kind and Check selects, a click on a row. Quiet variant: 15 rows, all Pass; J9 not judged (no `rpm -Va`), J4 / J6 not applicable (no at package) |
| Security > SELinux & Audit | `sestatus`: **permissive** (A1); 10 AVC denials of `httpd_t` (A2); `auditctl -s`: enabled 0 (A3); no audit rules (A4); `ANOM_ABEND` and `ANOM_PROMISCUOUS` records (A5); 40 failed authentications of `svcuser` in the audit log (A6); the audit configuration changed twice (A7); `setenforce 0` (A8); `/usr/bin/cat`, run as uid 48 without a login uid, on **5 kinds of secret files within two minutes** in the PATH records of the audit log (A9; `usermod`, `git` with two kinds and a backup with three kinds hours apart are in both variants); none of the five account files has a watch (A10). What the audit log recorded: a download piped to a shell, a reverse shell whose argument comes in two EXECVE pieces, a program from `/dev/shm` and a sudo command (`USER_CMD`) that decodes and runs - **by program and reason, never the command line** (A11); `example_hide` loaded with **insmod** and `br_netfilter` by hand, the three modules firewalld loaded only in the note (A12); `date` set the clock **back 7,200 seconds**, chronyd's four adjustments only in the note (A13); the events under the keys `example-secrets`, `exec`, `kernel_modules` and `time-change` (A14, Info); the audit daemon ended by a signal from a login session, an abort, and `lost 418` in `auditctl -s` (A15). The quiet variant holds the benign records of each and passes; its records carry no key |
| Security > Firewall & Exposure | the default zone is **trusted** (F2); telnet, tftp and redis listen on every interface (F4; that 7 services do is a fact of Network > Connections, not a check); `rp_filter` 0 and `accept_source_route` 1 (F5); `eth1` **PROMISC** (F6) |
| Security > Web Server TLS | httpd as RHEL ships it (`conf.d/ssl.conf`: no `SSLProtocol`, `SSLCipherSuite PROFILE=SYSTEM` - the crypto policy decides, not listed) and what is planted: the virtual host `shop.example.com` with **`SSLProtocol all -SSLv3`** (TLS 1.0 and 1.1 stay on) and the nginx server `api.example.net` with **`ssl_protocols TLSv1 TLSv1.1 TLSv1.2`**, read from `nginx -T` (T1); `RC4-SHA` and `DES-CBC3-SHA` in the virtual host's `SSLCipherSuite` (T2); `SSLCompression on` and `SSLInsecureRenegotiation on` (T3). The quiet variant has the stock httpd alone: all three pass, the notes name the policy and S8 |
| Security > Web Access Logs | `var/log/httpd/access_log` (combined log format), `ssl_access_log` and `var/log/nginx/access.log`: **203.0.113.50** with the user agents `artex-enrich/` and `norma/`, `sqlmap` from 198.51.100.61 and the Nmap scripts of the private 10.0.0.9, said to be private (W1, Medium for ARTEX's own user agent); the same 203.0.113.50 with **two minutes of 160 distinct paths and 152 answers 4xx each** under `curl`'s user agent (W2). In both variants and never listed: a browser, the monitoring probe 10.0.0.5 (600 requests, one path), a crawler with 130 answered paths in a minute, a client with 80 answers 404 on three paths. No URL is shown: the query strings hold the planted value |
| Security > Tracked Issues | the selected public issues (`backend/parsers/_tracked/catalogue.py`), written by `mock_tracked.py`. **CVE-2026-136270: Affected** - `installed-rpms` holds glibc 2.34-100.el9_4.2, older than the fixed 2.34-290.el9_9.2; RHSA-2026:111466: Not affected (openssl-libs is not installed). The quiet report holds the fixed glibc build: both Not affected, one GOOD line |
| System Activity Report > CPU / Memory / Network / Disk | 3 days (sar10, sar11, sar12, 10-min samples). On 10/12 **09:00-11:00: ~90 % busy** with iowait 6-10 %, memory climbs above 90 % used, `vdb`/`dm-4` await 45-75 ms, `eth1` ~94 % utilisation; after 11:00 stays at ~55 % |
| Kernel > Stack Traces | 1 trace, **Oct 11 09:14:02**: `WARNING: CPU: 3 PID: 4311 at drivers/example/example_fastpath.c:412 example_fastpath_poll+0x1a2/0x2f0 [example_fastpath]`, kernel **Tainted: G OE** (out-of-tree, unsigned module `example_fastpath`; `proc/sys/kernel/tainted` = 12288), Code: line, 7-frame call trace |
| Kernel > Hung Tasks | 2 entries: `example-worker:4311` blocked **122 s** (Oct 12 09:31:55, state D, pid 4311 ppid 4200, NFS write call trace) and **245 s** (09:34:00) |
| Kernel > OOM Killer | 2 OOM kills of `example-worker`: **Oct 10 03:12:41** (pid 4298, 29 GB anon-rss) and **Oct 11 22:45:09** (pid 4311, 30.5 GB), full Mem-Info / task table, "Out of memory: Killed process" |
| Kernel > Kdump | **not operational**: `kdump.service` disabled and inactive, `kexec_crash_loaded` 0 (256 MiB still reserved by `crashkernel=`); **one dump** in `/var/crash` from Sep 19 10:14, just before the last boot, with its `vmcore-dmesg.txt` (a NULL dereference in `example_fastpath`, pid 4311). Quiet variant: operational, no dump |
| Sos Report | `sos_reports/manifest.json` (sos 4.7): `sos report --batch --case-id=EXAMPLE-0001 --all-logs --plugin-timeout=300`, ran **Oct 12 14:28:10 -> 14:31:10** (3 min), 24 plugins, 689 commands |
| Sos Report > Blame | slowest `example_app` **60 s, timed out** (its `example-ctl dump --all` never returned), `logs` 42.5 s (`journalctl --no-pager` 38 s), `chrony` 31.6 s (three `chronyc -n` commands at 10.5 s each, rc 1); 13 failed commands, 5 `rc 127` (bpftool, devlink, chkconfig); `login` and `crypto` ran no command; plugin start/end times give the timeline |
| Log Collection > Log Viewer | 7 files: `journalctl (system)` (auto-selected, Oct 9-12), `journalctl (boot)`, `audit/audit.log`, `dnf.log`, `rhsm/rhsm.log`, `example-app/app.log`, `dnf.rpm.log`. Severities to filter: critical (example-cgi "critical: ... deprecated"), error, warning, info, debug (`level=debug` lines from example-worker), other. Issue detectors: **oom_killer** (4), **segfault** (`example-cgi[5123]: segfault at 0`, Oct 12 11:02:17), **disk_error** (`blk_update_request: I/O error, dev vdb`, XFS metadata I/O error), **network_error** (connection refused / timeout), **service_failed** (`Failed to start Example nightly backup.`, Oct 12 02:00:07), **authentication_failure** (`Failed password for invalid user admin from 198.51.100.23`). Processes to filter: sshd, kernel, httpd, example-worker, chronyd, setroubleshoot, NetworkManager, php-fpm, sssd_be, rsyslogd. Search ideas: `SELinux is preventing` (setroubleshoot, multi-line), `Can't synchronise` / `System clock wrong by 2.345678 seconds` (chrony drift), `taints kernel`, `RX ring buffer overrun`, `nfs: server 198.51.100.40 not responding`, `pm.max_children`. Time filter: narrow to Oct 11 09:00-10:00 to isolate the kernel WARNING; Oct 12 02:00 for the backup failure |
| audit.log (Log Viewer) | `type=AVC ... avc: denied { write } for pid=2305 comm="httpd" name="uploads" ... httpd_t ... httpd_sys_content_t` (the SELinux denial), USER_AUTH failures for `admin` from 198.51.100.23, ANOM_ABEND sig=11 for example-cgi |
| dnf.log / rhsm.log (Log Viewer) | dnf: daily metadata refresh, an ERROR on 10/11 (`example-tools` repo connection refused), kernel/openssl upgrades; rhsm: INFO with periodic WARNING (entitlement expires in 7 days) and ERROR (timeout) |

Other files to browse (not parsed into a panel): `sos_commands/chrony/chronyc_tracking`
(**2.3 s slow, Leap status Not synchronised, Stratum 0**),
`sos_commands/selinux/ausearch_-m_avc...` (the same denial),
`sos_commands/systemd/systemctl_list-units_--failed`, `sos_commands/kernel/dmesg`
and `dmesg_-T` (all kernel lines), `sos_commands/kernel/modinfo_example_fastpath`,
`installed-rpms`.

## Audit logs (`audit_logs/`, `mock_audit_logs.py`)

The API servers' audit logs in the real layout (`<apiserver>/<node>-audit.log.gz`, a rotated `-audit-<stamp>.log.gz` per master, `-termination.log.gz`, the `.audit_logs_listing` files, a plain `monitoring/<pod>/audit.log`) and the audit.k8s.io/v1 Event schema: 3,048 requests over two hours from three masters, service accounts, nodes and the oauth users `alice`, `bob-admin`, `svc-deployer`; planted: a **spike** of 400 denied (`403`) secret lists from `example-scanner/0.1 (burst)` in one minute, 20 **throttled** (`429`) Prometheus lists, alice denied on `openshift-config` secrets then reading `demo-app/db-credentials` three times, bob-admin **impersonating** the demo-app service account, svc-deployer denied early on an old registry secret (on master-2, outside the scan's first-100 sample: only the Events search finds it), **sensitive deletes** (a namespace, secrets, a configmap, a clusterrolebinding, a CRD) and **RBAC changes**, the **slowest** requests (8.5 s, 6.2 s, 3.2 s ...), long-running watches, deprecated endpoints calls, and 12 **malformed** lines. The cluster `APIServer` config (`cluster-scoped-resources/config.openshift.io/apiservers/cluster.yaml`) sets the audit profile **Default** with a custom rule (`system:authenticated:oauth` → WriteRequestBodies); master-2 records write bodies ("Mixed"): a deployment's image bump, JSON-patch scale 3→5 and scale/ subresource 5→2, resources and env changes, labels, a RoleBinding granted (alice, then bob-admin) and revoked with deleteOptions, a ClusterRole rule added, a ConfigMap key edit (one credential-like key masked), a Secret key rotation with run-time placeholder values (never shown), a node cordon + taint, CRD / webhook / SCC updates — the Audit > Changes page. `mock_audit_logs.generate(profile=...)` also builds the WriteRequestBodies / AllRequestBodies variants the tests use.

## Log Collection > Histogram (`--anomalies`, `mock_log_anomalies.py`)

The journal of `sosreport-node-01-2026-10-12-anomaly` is a day (2026-10-12) of routine traffic at a daily swing
(nginx access lines, a queue worker, sessions, sshd, chronyd, crond, containerd, a slow-request warning) and a
kubelet heartbeat every minute, with six anomalies planted (`PLANTED`, checked by `tests/log_histogram.test.py`):

| Time | Kind | What |
| --- | --- | --- |
| 06:00-06:30 | error spike | `sshd: Failed password for invalid user admin` x8 |
| 10:00-10:05 | volume spike | the nginx access lines x12 |
| 14:00-14:20 | burst | `kernel: nfs: server nfs01.example.test not responding, still trying`, 40 a minute (usually one every 20 minutes) |
| 16:33 | rare | `kernel: BUG: soft lockup - CPU#3 stuck for 23s!` once |
| 18:00- | new | `kernel: XFS (dm-3): metadata I/O error ...`, never before |
| 20:00- | stopped | the `PLEG is healthy` heartbeat stops |

The `flat` report is the control: the same traffic and heartbeat, nothing planted. `must-gather.local.1111111111`
plants `reconcile failed: conflict` errors in `demo-app/api-0/api` from 09:00 and an expired certificate in
`payments-demo/payments-1/gateway` from 15:00; `demo-app/api-1/api` has a previous log that ends in a panic.

## What is in the must-gather (`demo` cluster, OpenShift 4.16.12)

Collected 2026-10-12 14:40:12 UTC (top-level and image-dir `timestamp`;
`version` lists the degraded operators; `event-filter.html` stub). Image dir
`quay-io-openshift-release-dev-ocp-v4-0-art-dev-sha256-<hex>/` holds
`cluster-scoped-resources/{config.openshift.io/{clusterversions,
infrastructures, clusteroperators (19), networks.yaml, proxies, dnses},
core/nodes (5), machineconfiguration.openshift.io/machineconfigpools (2),
certificates.k8s.io/certificatesigningrequests (6)}`, `namespaces/{demo-app,
payments-demo, openshift-monitoring, openshift-etcd, kube-system, default}/`
with `core/events.yaml`, `apps/{deployments,replicasets,daemonsets,statefulsets}.yaml`,
`policy/poddisruptionbudgets.yaml`, `core/secrets.yaml`, `core/configmaps.yaml`
(payments-demo, openshift-etcd; kube-system has the one-object `configmaps/cluster-config-v1.yaml`),
`operators.coreos.com/{clusterserviceversions,subscriptions}` (one list file each in payments-demo, one file per
object in demo-app - the two shapes a gather holds them in),
and, from `mock_kinds.py`, again in both shapes (a list in one namespace, one file per object in the other):
`core/{services,endpoints,persistentvolumeclaims}`, `discovery.k8s.io/endpointslices.yaml`,
`route.openshift.io/routes`, `networking.k8s.io/ingresses.yaml`, `batch/{jobs,cronjobs}`,
`operators.coreos.com/{installplans,catalogsources,operatorgroups}`, with the cluster-scoped
`cluster-scoped-resources/core/persistentvolumes/*.yaml` (5) and `storage.k8s.io/storageclasses.yaml` (3),
and, from `mock_security.py` (all of it made up - no object, name, address or certificate comes from a real cluster),
what the Security pages read: `config.openshift.io/{oauths,images,featuregates,schedulers}/cluster.yaml`,
`operator.openshift.io/kubeapiservers/cluster.yaml`, `security.openshift.io/securitycontextconstraints/*.yaml` (15:
the 13 SCCs a cluster ships with the settings of each, and the made-up `example-app-scc` and `example-legacy-scc`; the
quiet gather holds them as one list file, `securitycontextconstraints.yaml`, without the planted `example-legacy-scc`),
`admissionregistration.k8s.io/{validating,mutating}webhookconfigurations/`, the IngressController of
`openshift-ingress-operator`, and the namespace `sec-demo` (the Namespace object, NetworkPolicies, three Deployments,
a DaemonSet with three pods, a denied-by-SCC event). Left out on purpose, to show a check that cannot be judged:
the Secrets of `kube-system`, the APIServices, any ACS namespace. The environment values it plants are
`PLACEHOLDER-...` strings; the weak certificate (RSA 1024, CN `legacy.apps.demo.example.test`) was generated for this mock.
`pods/<pod>/<pod>.yaml` and `pods/<pod>/<container>/<container>/logs/{current,previous}.log`
(19 pods), `monitoring/prometheus/rules.json` and `monitoring/alertmanager/alerts.json`,
and the control plane: `etcd_info/{member_list,endpoint_health,endpoint_status,alarm_list}.json`,
`etcd_info/object_count.json`, the three `openshift-etcd/pods/etcd-master-N` pods with etcd container logs
(etcd-master-1 with two rotated files under `logs/rotated/`, one of them `.gz`),
the static pods of `openshift-kube-apiserver`, `openshift-kube-controller-manager` and `openshift-kube-scheduler`,
and `cluster-scoped-resources/operator.openshift.io/{etcds,kubeapiservers,kubecontrollermanagers,kubeschedulers}/cluster.yaml`.

### Planted findings - checklist

| Panel | What to look for |
| --- | --- |
| Cluster | version **4.16.12**, channel stable-4.16, Kubernetes v1.29.8+f10c92d, OVNKubernetes, platform BareMetal, install method UPI, proxy `http://proxy.example.test:3128` configured; 19 operators: **`monitoring` Degraded=True** (reason UpdatingPrometheusK8sFailed), **`machine-config` Progressing=True**, Upgradeable=False on both; collection timestamps 14:40:12 - 14:42:53 |
| Cluster > Events | 22 events, 10 Warning: `BackOff` x42 (payments-worker), `Unhealthy` (liveness 503 on payments-api; readiness timeout on demo-cache), `NodeNotReady` (pods on worker-1; node events in `default`), **`SystemOOM`** on worker-0 ("victim process: api"), `FailedUpdate` (prometheus-k8s), `SlowRequest` (etcd-master-1), `TaintManagerEviction`; filters by namespace and reason |
| Cluster > Firing Alerts | **11 firing** of 14 rules: `KubeletDown` (**critical**), `KubePodCrashLooping`, `KubePodNotReady` (2 alerts), `KubeContainerWaiting`, `KubeNodeNotReady`, `KubeNodeUnreachable`, `ClusterOperatorDegraded`, `ClusterNotUpgradeable` (info), `etcdHighFsyncDurations`, `TargetDown`, `Watchdog`; inactive: `KubeDeploymentReplicasMismatch`, `KubeVersionMismatch`, `etcdMembersDown`; runbook links; ages relative to the collection time |
| Cluster > Control Plane | 4 components. **etcd**: database at 81% of its 8 GiB quota, 54% of the file free (defragmentation hint), 3 healthy members, leader master-0; log warnings per member with links to the Log Viewer: 36 slow requests, 7 slow disk syncs (3 of them in a rotated, gzipped file of the log) and 6 late heartbeats on etcd-master-1, a lost leader and a leader-changed error on etcd-master-0 and -2, 6 clock drift warnings. **kube-apiserver**: Progressing, master-2 at revision 11 of 12. **kube-controller-manager**: the pod on master-1 restarted 6 times. kube-scheduler: Healthy. The quiet gather: 4 components without a problem |
| Compute > Nodes | 5 nodes: master-0..2 (8 CPU / 32 GiB, 10.0.0.11-13), worker-0 and **worker-1** (16 CPU / 64 GiB, 10.0.0.21-22). **worker-1 Ready = Unknown** ("Kubelet stopped posting node status", since 11:28 UTC) with `node.kubernetes.io/unreachable` NoSchedule/NoExecute taints and MCO annotation "failed to drain node"; all RHCOS 416.94, cri-o 1.29.8 |
| Network > Service | 7 services in 2 namespaces. **`demo-app/demo-batch`: No pods** (its selector matches none); **`payments-demo/payments-worker`: No ready endpoints** (its one address is not ready; from the Endpoints object); `demo-web` 2 of 3 addresses ready (EndpointSlices); an ExternalName and a headless Service are not judged |
| Network > Route | 4 routes. **`demo-app/demo-legacy`: Service missing**, and its certificate expired 12 days ago; **`payments-admin`: Not admitted** (HostAlreadyClaimed); **`demo-web`: certificate expires in 19 days**; `payments` Admitted, certificate valid to 2028, its `spec.tls.key` (a placeholder, no key) masked by the parser |
| Network > Ingress | 1 ingress. **`demo-app/demo-web`: Service missing** - the `/batch` path names `demo-batch-v2`; `/` goes to `demo-web` |
| Network > Node Network Config (NNCP) | 3 policies for the workers: `worker-bond0` (bond0 active-backup eth1 primary / eth2, VLAN 100 with 198.51.100.121/24, routes, DNS) Available; **`worker-br-ex` Degraded** (ovs-bridge br-ex over bond0 + the internal port 203.0.113.21/24): worker-1's enactment **Failing** ("ovs port bond0 not found on br-ex"); NodeNetworkStates: worker-0 as desired, **worker-1 mismatches** (br-ex missing its bond0 port, bond0 / eth1 / eth2 at MTU 1500, other addresses); `worker-br-vm` (the localnet bridge `br-vm` over eth3, OVN bridge mapping vlan-net) Available: on every node ovn-controller's patch ports sit on br-vm (`patch-localnet.vlan.br-vm.100.1_ovn_localnet_port-to-br-int`, `…704…`, `patch-br-vm_<node>-to-br-int`, one classified by its patch type only) - **no mismatch**; on worker-1 br-vm has **lost eth3 and carries eth4** (missing / unexpected); br-int, ovn-k8s-mp0 and genev_sys_6081 exist on every node, named by no policy |
| Compute > Machine Config Pools | `master` Updated (3/3); **`worker` Degraded=True, Updating, 1 ready / 1 degraded / 1 unavailable of 2**, NodeDegraded message naming worker-1 |
| Workloads > Pod | 19 pods. **`payments-demo/payments-worker-7b8c9d0e1-efghi` CrashLoopBackOff, 42 restarts**, 0/1 ready, lastState Error exit 1; its `previous.log` holds the Python traceback (`ConfigError: DATABASE_URL is empty: secret postgres-demo-credentials has no key 'url'`), `current.log` empty. **`payments-api-5f6d7c8b9-zabcd` lastState OOMKilled (exit 137), 7 restarts**, memory limit 256Mi; its `previous.log` ends with `fatal error: out of memory`. **`demo-app/demo-web-7d9f8b6c5-klmno` on worker-1: Running but Not Ready** (0/1). `prometheus-k8s-1` and `node-exporter-eeeee` on worker-1 not ready. Healthy: demo-web x2, demo-cache, payments-api-...-uvwxy, postgres-demo-0, etcd-master-0..2 (4 containers each), alertmanager-main-0 |
| Workloads > Deployment | **`payments-worker` 0/1 available, Progressing=False (ProgressDeadlineExceeded)**; `payments-api` 2/2 (but one container OOM-restarting); **`demo-web` 2/3 available**; demo-cache, cluster-monitoring-operator, prometheus-operator 1/1 |
| Workloads > Replica Set | demo-web-7d9f8b6c5 (3 desired / 2 ready), demo-cache-6c8d7f9b4, payments-api-5f6d7c8b9, **payments-worker-7b8c9d0e1 (1 / 0 ready)** |
| Workloads > Daemon Set | **`openshift-monitoring/node-exporter` desired 5, ready 4, unavailable 1** |
| Workloads > Stateful Set | **`prometheus-k8s` 1/2 ready**; `alertmanager-main` 1/1; `payments-demo/postgres-demo` 1/1 |
| Workloads > Pod Disruption Budget | **`payments-api-pdb` disruptionsAllowed 0** (minAvailable 2 of 2); `prometheus-k8s` and `alertmanager-main` 0 allowed; `demo-web-pdb` allows 1 |
| Workloads > Config Map | 4 config maps in 3 namespaces. **`payments-demo/payments-config`**: 6 keys (5 data, 1 binary), 279 B, owner Deployment `payments-api`, used by Deployment `payments-api` (projected volume `settings`, envFrom) and pod `payments-api-5f6d7c8b9-uvwxy` (volume `config`, env `LOG_LEVEL`), each linked to its detail (`kube-root-ca.crt` is used by that pod's service account volume); `application.yaml` is multi-line, `logo.png` shows as "binary, 70 B", **`db_password` and `api-token` are masked** (`•••• (31 bytes)`, `•••• (28 bytes)`; placeholders, shown by "Reveal masked values", masked in the JSON viewer and in the last-applied annotation too); Finding: edited by `kubectl-edit` 20 min before the gather. `kube-root-ca.crt` (the CA text, not masked), `openshift-etcd/etcd-endpoints` (3 keys), `kube-system/cluster-config-v1` (the install-config, from the one-object file). The Pod detail of `payments-api-5f6d7c8b9-uvwxy` links the config map from its env and its volume |
| Workloads > Secret | 12 secrets in 2 namespaces (7 `kubernetes.io/tls`, 3 `Opaque`, a service account token, a `dockerconfigjson`). **`payments-demo/payments-api-secrets`**: 4 keys, owner Deployment `payments-api`; **every value is masked** (`•••• (32 bytes)` ...; placeholders), "Reveal masked values" decodes `api-token` and the multi-line `client.properties`, shows `keystore.p12` as "binary, 48 B"; `signing-key` reads **"not collected by must-gather"** (emptied, as `oc adm inspect` writes a secret); the last-applied annotation is masked whole; Finding: edited by `kubectl-edit` 35 min before the gather. `payments-builder-token-x7k2p` (service account `payments-builder`, only `ca.crt` collected), `payments-pull-secret` (nothing collected: no Reveal), `payments-api-tls` (links to its entry in TLS Secret Expiration). The Pod detail of `payments-api-5f6d7c8b9-uvwxy` and the Deployment detail of `payments-api` link the secrets from env, env from, the `tls` volume and the image pull secrets; each secret's Used by links back: `payments-api-secrets` by Deployment `payments-api` and that pod (envFrom, env `API_TOKEN`), `payments-api-tls` (projected volume `settings`, volume `tls`), `payments-pull-secret` (image pull secret), `postgres-demo-credentials` by pod `payments-worker-7b8c9d0e1-efghi` (env `DATABASE_URL`); the token secret is used by nothing |
| Workloads > ClusterServiceVersion | 4 CSVs of made-up operators in 2 namespaces. **`demo-app/example-audit-operator.v2.0.0` Failed (InstallCheckFailed: install timeout)**, its phase history under Conditions; `example-cache-operator.v0.9.0` and `payments-demo/example-ledger-operator.v1.4.2` Succeeded; `demo-app/example-ledger-operator.v1.4.2` is the copy OLM makes of the ledger operator (linked to its original, hidden by "Hide copies") |
| Workloads > Subscription | 5 subscriptions in 2 namespaces. **`payments-demo/example-mesh-operator` ResolutionFailed** (its catalog `example-partner-catalog` unhealthy, nothing installed); **`demo-app/example-cache-operator` UpgradePending**: Manual approval, install plan `install-x4k9q` waits, v0.9.0 installed and v0.10.0 current; `example-audit-operator` and `example-ledger-operator` AtLatestKnown, their installed CSV a link to its detail **`payments-demo/example-backup-operator`**: its catalog `example-retired-catalog` and its install plan `install-q8w3z` are not in the gather (two findings of its detail); `example-ledger-operator` names an install plan OLM already removed (a note). The catalogs are `demo-app/example-catalog` and `payments-demo/example-partner-catalog` |
| Workloads > InstallPlan | 3 plans. **`payments-demo/install-f3h8n` Failed** (InstallComponentFailed: bundle unpacking failed); **`demo-app/install-x4k9q` RequiresApproval** (Manual, not approved); `install-b7m2t` Complete. The manifests the steps embed are left out of the page |
| Workloads > CatalogSource | 2 catalogs. **`payments-demo/example-partner-catalog` TRANSIENT_FAILURE**; `demo-app/example-catalog` READY, read by 3 subscriptions |
| Workloads > OperatorGroup | 3 groups. **Two in `demo-app`** (`demo-app-operators`, `demo-app-extra`): Multiple OperatorGroups; `payments-demo-operators` alone in its namespace |
| Workloads > Job | 5 jobs. **`demo-app/demo-migrate-schema` Failed** (BackoffLimitExceeded, 4 failed pods); **`payments-demo/payments-settle-28811520` Retrying** (2 failed, 1 active); `demo-report-28811880` Active; two Complete. The Findings count the 2 active Jobs |
| Workloads > CronJob | 4 cron jobs. **`demo-backup` Schedule missed** (`@hourly`, last scheduled 9 h 40 min before the gather); **`demo-cleanup` Suspended**; `demo-report` (`*/30 * * * *`) Active; `payments-settle` (`15 2 * * 1-5`, a schedule the page does not judge) |
| Workloads > PersistentVolumeClaim | 4 claims. **`payments-demo/payments-old` Lost** (its volume `pv-demo-0009` is gone); **`payments-archive` Pending**, its StorageClass `example-archive` is not in the gather; `data-postgres-demo-0` Bound, mounted by `postgres-demo-0`; `demo-app/demo-cache-data` Bound |
| Workloads > SCC | 15 SCCs (cluster-scoped), a plain list: no check, verdict or severity. 13 **Platform** (shipped by OpenShift: `anyuid`, `hostaccess`, `hostmount-anyuid`, `hostnetwork`, `hostnetwork-v2`, `nested-container`, `node-exporter`, `nonroot`, `nonroot-v2`, `privileged`, `restricted`, `restricted-v2`, `restricted-v3`), 2 **Custom**: `example-app-scc` (priority 5, `MustRunAs 1001`, FSGroup 2000-2999, read-only root filesystem, 2 pods: `demo-cache` and `demo-migrate`) and `example-legacy-scc` (priority 20, privileged, every host access). Pods by the annotation `openshift.io/scc`: `restricted-v2` 31, `hostaccess` 3, `example-app-scc` 2, `privileged` 1 (37 of 37). A row opens to every setting, the users and groups, the pods (links to Workloads > Pod) and the JSON. Security > SCC & Admission `A6` (`example-legacy-scc`) and `A7` (`anyuid`) link here |
| Storage > PersistentVolume | 5 volumes (cluster-scoped). **`pv-demo-0004` Failed** (VolumeFailedDelete); **`pv-demo-0003` Released** (its claim `payments-demo/payments-export` is gone, Retain); `pv-demo-0005` Available; two Bound (one CSI, one NFS at 192.0.2.50) |
| Storage > StorageClass | 3 classes (cluster-scoped). **`example-fast` and `example-standard` are both marked default**; `example-nfs` is not |
| Security > Security Checks | 119 of 122 checks (ACS is not in the gather, so H1-H3 are not listed). **`A1`, `G4`, `F12` and `K1`: Not in this must-gather** (the Secrets of `kube-system` and the APIServices are left out; the Compliance Operator's results are not in a default gather) - never Pass; `D10` is not applicable (bare metal). Violations planted in the configuration: A3 HTPasswd provider, A4 / A5 token lifetime and idle timeout, B2 no encryption at rest, B3 an `Old` TLS profile, B4 a CORS pattern that matches anything, B5 `unsupportedConfigOverrides`, C1-C4 registries and signatures, D4 `TechPreviewNoUpgrade`, D5 schedulable masters, A6 / A7 SCCs, F4 / F5 webhooks. Each row's detail: the secure setting, the remediation, what was found |
| Security > Workload Security | one row per workload. **`sec-demo/legacy-admin`: High**, 20+ findings (privileged, host namespaces, hostPort 80, sshd port, the CRI-O socket, a whole host directory, `DB_PASSWORD` / `API_TOKEN` in the environment - **the value is never shown**, `:latest`, the `privileged` SCC, a break-glass annotation); `node-agent` is one row for its 3 pods; `sec-report` (scaled to zero) is judged by its template; **`frontend` passes**. The Namespaces, Check and Severity selects narrow the list; `openshift-*` namespaces are rows like any other |
| Security > Network Exposure, Authentication, API Server & Encryption, Image Policy, SCC & Admission, Secrets & Config | the same checks by area. Network: `demo-legacy` allows plain HTTP (F1), `sec-demo` has a policy but no default deny (F2). Secrets & Config: a ConfigMap key that looks like a secret - **the key name only** (F6), the expired / expiring certificates (E1, E2) and `node-exporter-tls` with a **1024-bit RSA key** (E3) |
| Security > RBAC | the bindings every cluster has (so the collection reads as complete) and what is planted: `example-ops-admins` gives cluster-admin to a user and to `sec-demo`'s default service account (R1, R6), `example-everyone-edit` gives edit to `system:authenticated` (**R2, Critical**), `self-provisioners` (R3), the roles `example-wildcard` (R4) and `example-binder` (R5) |
| Security > Node Configuration | the KubeletConfig `example-kubelet`: anonymous access, the read-only port, no idle timeout (N1, N3, N4); the custom MachineConfig `99-example-node-tuning`: `enforcing=0` (N5), another login (N6), a sudoers file and a setuid file (N7), a unit of its own (N8) - **never a file's content or a key**. The installer's and the rendered MachineConfigs are not listed |
| Security > Tracked Issues | written by `mock_tracked.py`. **CVE-2026-130877: Affected** - the CSV `external-secrets-operator.v1.0.0` (provider Red Hat) and the Subscription `openshift-external-secrets-operator` from `redhat-operators` in `external-secrets-operator`; the OLMConfig `cluster` does not turn role aggregation off (Not seen); the OpenShift release (4.16.12) is shown, not judged. Its sign of exploitation links to the Audit page (filters: resource secretstores, verb create / update / patch), where one planted event answers: `alice` updates the SecretStore `demo-app/example-store` from 198.51.100.23 (a rotated file of its own, `master-1-audit-2026-10-12T13-10-12.000.log.gz`). The quiet gather has no such operator and no such event: Not affected |
| Security > the checks beyond the StackRox checklist, on the area pages | Workload Security: `legacy-admin` also runs as root (X5), sets an unsafe sysctl (X6), is `spc_t` (X8), mounts the containerd socket (X9) and `/root` (X10). Authentication: an LDAP provider without TLS that maps by name (A9, A10), a Google provider open to any account (A11), the OAuth client `example-legacy-portal` (A12). Network: the IngressController's own certificate and route admission (F7, F8), `demo-web`'s external IP (F9). SCC & Admission: no project template (D8). Image Policy: the registry's default route (C7). Secrets & Config: a service account token Secret (A8) |
| Security > Certificate Signing Requests | 6 CSRs (kubelet-serving): 4 Approved (NodeCSRApprove), **2 Pending for `system:node:worker-1`** (csr-f8q3w, csr-h2n7c) |
| Security > TLS Secret Expiration | 7 certificates: **`thanos-querier-tls` Expired (12 days ago)**, **Expiring Soon: `node-exporter-tls` (20 days), `payments-demo/payments-api-tls` (24 days), `kube-state-metrics-tls` (58 days)**; Valid: prometheus-k8s-tls, alertmanager-main-tls (700 days), metrics-client-certs (330 days). Days are relative to the collection time, not today |

Root-cause thread for a guided tour: worker-1's kubelet stopped (NotReady,
taints, 2 pending CSRs, worker MCP degraded, node-exporter 4/5, prometheus-k8s
1/2, monitoring operator degraded, KubeletDown/TargetDown alerts, pods on it
not ready); independently payments-worker crash-loops on a missing secret key
and payments-api is OOM-killed at its 256Mi limit (SystemOOM event on worker-0).

## Parser issues found while verifying (fixed, guarded by tests/diagnostics-parsers.test.py)

1. must-gather "Security & Certificates" header 500ed (no `parsers.mustgather.security`
   module or `mustgather_security.html`); it now renders an overview of both sub-tabs
   (certificate counts by status, expiring certificates, pending CSRs, links).
2. sosreport "OpenStack > DPDK" 500ed on any non-OpenStack host (`parse_pmd_stats()`
   opened the pmd-stats-show capture unguarded); the tab now says the data is not
   available in this report.
3. dmidecode tested `Status.*Critical` before `Non-Critical`, so a PSU reporting
   `Status: Present, Non-Critical` showed ERROR instead of WARN.
4. kernel_hung_task required `pid:4311 ppid:4200`; RHEL 8/9 kernels print
   `pid: 4311 ppid:  4200`. The journal mock now carries the real format plus one
   legacy line.
5. cstates built `state_names` in `os.listdir` order; now numeric state order.
6. mustgather pod referenced `pod_name` before assignment in its `except` branch,
   so an unreadable pod YAML raised NameError instead of reporting the file.
