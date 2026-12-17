"""The security checks of a sosreport: the catalogue (signs of a compromise and dangerous configuration that a
sosreport can answer) and the one way a check's result becomes a row of the shared kinds page
(templates/tabs/_kinds.html, the page the must-gather security checks use), a detail and a line of the Findings
strip.

A check has three outcomes, never two:

    violation   what was read is a sign of compromise or not the secure setting: what was found is listed (an
                account's or a process's name, a file, an option - never a secret)
    pass        what was read shows nothing wrong
    missing     what the check reads is not in this sosreport: said the way every Diagnostics page says it
                (findings.no_data: what is missing, where the parser looked, why) - never a pass

and `na` (the check does not apply to this host).

Every check is jacarium's own (the source reads "Jacarium") and names what it is based on: the recommendation of
the CIS Red Hat Enterprise Linux 9 Benchmark by its version, section number and title, the requirement of the DISA
STIG for RHEL 9 by its id, the MITRE ATT&CK technique by its id and name. Each was checked against a public source:
the benchmark's and the STIG's control files of ComplianceAsCode/content (products/rhel9/controls/cis_rhel9.yml,
stig_rhel9.yml) and ATT&CK's own STIX data (v20.1, where Impair Defenses' sub-techniques moved to T1685 / T1686 and mining is T1496.001, Compute Hijacking);
S13 (post-quantum readiness) names the section of NIST IR 8547 (the final report of October 2026), read in the report itself;
S14 (SHA-1 and DSA signatures) the sections of NIST SP 800-131A Rev. 2 (March 2019), read in the publication. What a crypto-policy
subpolicy does (S8) was read in the .pmod files of the crypto-policies package itself (parsers/sosreport/sec_ssh.py names them). A
check nothing public could be cited for names none (A2). The checks that follow Microsoft Threat Intelligence's report on the ARTEX
framework (P16, P17, A9, W1, W2; 2026-11-25) name ATT&CK techniques of that report, each looked up in the STIX data. What the audit log recorded (A11-A15) and brute force beyond one address (L11-L14) cite ATT&CK v20.1 and the benchmark where a technique or a recommendation exists; A13 (the clock) has no technique, A14 (a review aid) cites nothing. The reference is in the list (its own column, the whole text in the hover
text), in the detail and in the Findings line.

Nothing here prints a secret: /etc/shadow is not in a sosreport, a password field of /etc/passwd is only ever
compared with 'x', a command line is reduced to its program and the reason it matched (an argument can hold a
password or a token), a sudoers or sshd line is an option's name and value. What a sosreport cannot show is said on
every page (LIMITS): a clean result is not a clean host.

Cost: a page evaluates its own checks only, when it is opened - nothing runs when the report is loaded. A log is
read as a stream, a line at a time, into counters of bounded size; the scan of a log is kept per file (path, size,
mtime), so the Security Checks page and the group page do not read it again."""
import glob
import ipaddress
import os
import re
from datetime import datetime, timedelta
from urllib.parse import quote

from parsers.findings import finding, no_data, recall, remember, sort_findings
# the page's pieces (the list's description, a badge, a link, a detail table, the verdict): the shared kinds page's
from parsers import _kinds

from ._common import open_text, report_root
from parsers import reportfs

TAB = 'security'
SOURCE = 'Jacarium'
SEVERITIES = ('Critical', 'High', 'Medium', 'Low', 'Info')
BADGE = {'Critical': 'bad', 'High': 'bad', 'Medium': 'warn', 'Low': 'info', 'Info': 'info'}
LIMITS = ('A sosreport cannot show: memory contents (malware that lives only in memory), files sos does not collect (home directories, /etc/shadow, authorized_keys, web roots), '
          'the integrity of the whole filesystem (only `rpm -Va`, when sos was asked for it), the content of network traffic, anything before the first line of the logs or deleted from them',
          'a clean result is not a clean host: the report is a snapshot taken on the host itself, by tools a compromised host can subvert')
ITEMS_MAX = 500
AREAS = {'sec_logins': 'Logins & Accounts', 'sec_ssh': 'SSH & Authentication', 'sec_persistence': 'Processes & Persistence', 'sec_jobs': 'Scheduled Jobs', 'sec_selinux': 'SELinux & Audit', 'sec_firewall': 'Firewall & Exposure'}
CIS = 'CIS RHEL 9 Benchmark v2.0.0'
STIG = 'DISA STIG RHEL 9 V2R10'
# the recommendations cited, by title: the section of the benchmark's version above
CIS_SECTIONS = {
    'Ensure gpgcheck is globally activated': '1.2.1.2',
    'Ensure the SELinux mode is enforcing': '1.3.1.5',
    'Ensure address space layout randomization is enabled': '1.5.1',
    'Ensure system wide crypto policy is not set to legacy': '1.6.1',
    'Ensure system wide crypto policy disables sha1 hash and signature support': '1.6.3',
    'Ensure ftp server services are not in use': '2.1.7',
    'Ensure telnet server services are not in use': '2.1.15',
    'Ensure tftp server services are not in use': '2.1.16',
    'Ensure only approved services are listening on a network interface': '2.1.22',
    'Ensure crontab is restricted to authorized users': '2.4.1.8',
    'Ensure at is restricted to authorized users': '2.4.2.1',
    'Ensure source routed packets are not accepted': '3.3.8',
    'Ensure tcp syn cookies is enabled': '3.3.10',
    'Ensure a single firewall configuration utility is in use': '4.1.2',
    'Ensure firewalld drops unnecessary services and ports': '4.2.1',
    'Ensure nftables default deny firewall policy': '4.3.3',
    'Ensure sshd Ciphers are configured': '5.1.4',
    'Ensure sshd KexAlgorithms is configured': '5.1.5',
    'Ensure sshd MACs are configured': '5.1.6',
    'Ensure sshd DisableForwarding is enabled': '5.1.10',
    'Ensure sshd HostbasedAuthentication is disabled': '5.1.12',
    'Ensure sshd IgnoreRhosts is enabled': '5.1.13',
    'Ensure sshd PermitEmptyPasswords is disabled': '5.1.19',
    'Ensure sshd PermitRootLogin is disabled': '5.1.20',
    'Ensure sshd PermitUserEnvironment is disabled': '5.1.21',
    'Ensure users must provide password for escalation': '5.2.4',
    'Ensure re-authentication for privilege escalation is not disabled globally': '5.2.5',
    'Ensure password failed attempts lockout is configured': '5.3.3.1.1',
    'Ensure pam_unix does not include nullok': '5.3.3.4.1',
    'Ensure root is the only UID 0 account': '5.4.2.1',
    'Ensure system accounts do not have a valid login shell': '5.4.2.7',
    'Ensure audit_backlog_limit is sufficient': '6.3.1.3',
    'Ensure auditd service is enabled and active': '6.3.1.4',
    'Ensure actions as another user are always logged': '6.3.3.2',
    'Ensure events that modify date and time information are collected': '6.3.3.4',
    'Ensure events that modify user/group information are collected': '6.3.3.8',
    'Ensure kernel module loading unloading and modification is collected': '6.3.3.19',
    'Ensure the running and on disk configuration is the same': '6.3.3.21',
    'Ensure accounts in /etc/passwd use shadowed passwords': '7.2.1',
}
ATTACK = 'MITRE ATT&CK'
NIST = 'NIST IR 8547'        # Transition to Post-Quantum Cryptography Standards, the final report (October 2026)
NIST_131A = 'NIST SP 800-131A Rev. 2'        # Transitioning the Use of Cryptographic Algorithms and Key Lengths (March 2019)
NIST_DOCS = (NIST, NIST_131A)
CHECKS = {}


def _c(cid, title, severity, area, look, secure, fix, refs, more=''):
    CHECKS[cid] = {'id': cid, 'title': title, 'severity': severity, 'area': area, 'look': look, 'secure': secure, 'fix': fix, 'refs': list(refs), 'more': more}


def cis(title):
    """'CIS RHEL 9 Benchmark v2.0.0 5.1.20 (Ensure sshd PermitRootLogin is disabled)'."""
    return f"{CIS} {CIS_SECTIONS[title]} ({title})"


def stig(rule, title):
    """'DISA STIG RHEL 9 V2R10 RHEL-09-671010 (RHEL 9 must enable FIPS mode.)'."""
    return f"{STIG} {rule} ({title})"


def attack(tid, name):
    return f"{ATTACK} {tid} ({name})"


def nist(section, title, doc=NIST):
    """'NIST IR 8547 4.1.2 (Key Establishment)'; doc: another of NIST_DOCS."""
    return f"{doc} {section} ({title})"


# 1. Logins & Accounts
_c('L1', 'Many failed SSH logins from one address', 'Medium', 'sec_logins', 'var/log/secure, else the journal: sshd "Failed ..." lines per source address', 'no address with 20 or more failures',
   'Block the address, keep password logins off (PasswordAuthentication no) and limit who may log in (AllowUsers / AllowGroups).',
   [attack('T1110', 'Brute Force'), cis('Ensure password failed attempts lockout is configured')], 'A host that is reachable from the internet sees this all the time; what matters is whether a login followed (L2).')
_c('L2', 'Successful login after repeated failures from the same address', 'High', 'sec_logins', 'var/log/secure, else the journal: an "Accepted ..." line after 5 or more failures from that address', 'none',
   'Treat the account as compromised until shown otherwise: check what the session did (the audit log, the shell history on the host), change the credentials, look at L6 and the persistence checks.',
   [attack('T1110', 'Brute Force'), attack('T1078', 'Valid Accounts')])
_c('L3', 'Direct root login over SSH', 'Medium', 'sec_logins', 'var/log/secure, else the journal ("Accepted ... for root"), and `last -F`', 'no root session from the network',
   'Log in as a named user and use sudo; set PermitRootLogin no (S1).', [cis('Ensure sshd PermitRootLogin is disabled'), attack('T1078.003', 'Valid Accounts: Local Accounts')])
_c('L4', 'Account with UID 0 besides root', 'High', 'sec_logins', 'etc/passwd: the third field', 'root is the only UID 0 account',
   'Remove the account or give it a UID of its own; a second UID 0 account is a classic way to keep access.', [cis('Ensure root is the only UID 0 account'), attack('T1136.001', 'Create Account: Local Account')])
_c('L5', 'System account with a login shell', 'Medium', 'sec_logins', 'etc/passwd: accounts below UID 1000 whose shell is not nologin / false', 'no system account can log in',
   'usermod -s /sbin/nologin <account>, unless the service really needs a shell.', [cis('Ensure system accounts do not have a valid login shell'), attack('T1078.003', 'Valid Accounts: Local Accounts')])
_c('L6', 'Accounts or group memberships changed', 'Low', 'sec_logins',
   'var/log/secure, else the journal: useradd, groupadd and usermod lines; var/log/audit/audit.log*: ADD_USER, DEL_USER, USER_MGMT, ADD_GROUP, DEL_GROUP and GRP_MGMT records',
   'no account or group created, changed or removed in the logs\' range',
   'Confirm each change was intended; an account added to wheel or with UID 0 is raised to High.', [attack('T1136.001', 'Create Account: Local Account'), attack('T1098', 'Account Manipulation')],
   'One check, two sources: a change that both logs hold is listed once, with what each says - the secure log has the UID and the time, the audit log who did it (the login uid, which stays the same through su and sudo) '
   'and what the secure log does not write (a removed account, a changed UID, shell or home directory, a group\'s administrators). Either log alone is enough to judge. Not read from the audit log: USER_ROLE_CHANGE '
   '(pam_selinux writes one at every login), CHGRP_ID (newgrp: a session\'s group, not the account\'s), password changes (USER_CHAUTHTOK).')
_c('L7', 'sudo without a password, or for every command', 'Medium', 'sec_logins', 'etc/sudoers, etc/sudoers.d/*: NOPASSWD and !authenticate rules', 'no rule gives ALL without a password',
   'Name the commands a rule allows and drop NOPASSWD; the wheel group with a password is the usual rule.', [cis('Ensure users must provide password for escalation'), cis('Ensure re-authentication for privilege escalation is not disabled globally'), attack('T1548.003', 'Abuse Elevation Control Mechanism: Sudo and Sudo Caching')])
_c('L8', 'Account without a shadowed password', 'High', 'sec_logins', 'etc/passwd: the second field', 'every account has "x" (the password is in /etc/shadow)',
   'An empty field is an account without a password; pwconv moves a hash out of /etc/passwd. Only the field\'s kind is read, never its value.', [cis('Ensure accounts in /etc/passwd use shadowed passwords')],
   '/etc/shadow is not in a sosreport: an empty or weak password there cannot be seen.')
_c('L9', 'Successful logins from outside the host\'s networks', 'Low', 'sec_logins', 'var/log/secure, else the journal, and `last -F`, against the host\'s own subnets (`ip address`)', 'every login comes from a directly connected network',
   'Expected for a host that is administered through a jump host or a VPN; anything else deserves a look at the account and the address.', [attack('T1078', 'Valid Accounts'), attack('T1021.004', 'Remote Services: SSH')])
_c('L10', 'Refused sudo or su attempts', 'Medium', 'sec_logins', 'var/log/secure, else the journal: "NOT in sudoers", incorrect sudo passwords, failed su', 'none',
   'A user who is not allowed tried to become root: ask why, or look at how that account is used.', [attack('T1548.003', 'Abuse Elevation Control Mechanism: Sudo and Sudo Caching')])
# 2. SSH & Authentication
_c('S1', 'sshd permits root logins', 'Medium', 'sec_ssh', 'sshd -T, else etc/ssh/sshd_config and sshd_config.d: PermitRootLogin', 'no (prohibit-password allows keys only)',
   'PermitRootLogin no', [cis('Ensure sshd PermitRootLogin is disabled'), attack('T1078.003', 'Valid Accounts: Local Accounts')])
_c('S2', 'sshd permits empty passwords', 'High', 'sec_ssh', 'sshd -T, else etc/ssh/sshd_config: PermitEmptyPasswords', 'no', 'PermitEmptyPasswords no', [cis('Ensure sshd PermitEmptyPasswords is disabled')])
_c('S3', 'sshd accepts passwords', 'Low', 'sec_ssh', 'sshd -T, else etc/ssh/sshd_config: PasswordAuthentication', 'no (keys or GSSAPI only)',
   'PasswordAuthentication no, once every user has a key: a password login is what a brute force needs (L1).', [attack('T1110', 'Brute Force')])
_c('S4', 'sshd forwards X11', 'Low', 'sec_ssh', 'sshd -T, else etc/ssh/sshd_config: X11Forwarding', 'no', 'X11Forwarding no', [cis('Ensure sshd DisableForwarding is enabled')])
_c('S5', 'sshd offers weak algorithms', 'Low', 'sec_ssh', 'sshd -T, else etc/ssh/sshd_config: Ciphers, MACs, KexAlgorithms', 'no CBC, RC4 or 3DES cipher, no MD5 or SHA-1 MAC, no SHA-1 key exchange',
   'Leave the lists to the system crypto policy (update-crypto-policies --set DEFAULT or stricter) or remove the weak names.',
   [cis('Ensure sshd Ciphers are configured'), cis('Ensure sshd KexAlgorithms is configured'), cis('Ensure sshd MACs are configured')], 'RC4, 3DES, MD5 or the 1024-bit group1 exchange raise it to Medium.')
_c('S6', 'sshd allows protocol 1', 'High', 'sec_ssh', 'etc/ssh/sshd_config: Protocol', '2 (the only one since OpenSSH 7.4)', 'Protocol 2', [attack('T1557', 'Adversary-in-the-Middle')])
_c('S7', 'sshd trusts hosts or user environments', 'Medium', 'sec_ssh', 'sshd -T, else etc/ssh/sshd_config: HostbasedAuthentication, IgnoreRhosts, PermitUserEnvironment, StrictModes', 'no, yes, no, yes',
   'HostbasedAuthentication no, IgnoreRhosts yes, PermitUserEnvironment no, StrictModes yes',
   [cis('Ensure sshd HostbasedAuthentication is disabled'), cis('Ensure sshd IgnoreRhosts is enabled'), cis('Ensure sshd PermitUserEnvironment is disabled')])
_c('S8', 'System crypto policy is weakened', 'Medium', 'sec_ssh',
   'etc/crypto-policies/state/current, update-crypto-policies --show, etc/crypto-policies/config: the policy and its subpolicies; etc/crypto-policies/policies/modules/*.pmod for a subpolicy of the host\'s own',
   'DEFAULT, FUTURE or FIPS, with no subpolicy that turns back on what the policy turned off (SHA1, AD-SUPPORT-LEGACY, NO-ENFORCE-EMS)',
   'update-crypto-policies --set DEFAULT, or the policy that is set without the subpolicy that weakens it (update-crypto-policies --set DEFAULT:NO-SHA1 keeps a subpolicy that restricts), and a restart of the services. '
   'Fix what needed the weaker policy instead: a peer that only signs with SHA-1, an Active Directory account that still has only RC4 keys.',
   [cis('Ensure system wide crypto policy is not set to legacy'), cis('Ensure system wide crypto policy disables sha1 hash and signature support')],
   'LEGACY, the SHA1 subpolicy (RHEL 9) and AD-SUPPORT-LEGACY (RC4 and MD5 for Kerberos) are Medium, as is AD-SUPPORT on RHEL 8, where it turns on RC4; NO-ENFORCE-EMS (TLS 1.2 without the Extended Master Secret under FIPS) is Low. '
   'A subpolicy of the host\'s own is read: one that turns on SHA-1, MD5, DSA, RC4, 3DES, TLS 1.0 or 1.1 or keys below 2048 bits is Medium, one that only removes algorithms is not listed, '
   'anything else - and one whose file is not in the report - is listed as Info, to review. Not listed: the subpolicies that restrict (NO-SHA1, NO-HMAC-SHA1, NO-CAMELLIA, ECDHE-ONLY, OSPP) '
   'or add post-quantum algorithms (PQ, TEST-PQ), NO-PQ, and AD-SUPPORT on RHEL 9 and later (AES-256 with HMAC-SHA1 for Kerberos). A policy of the host\'s own (a .pol file) is not judged.')
_c('S9', 'FIPS mode is off', 'Info', 'sec_ssh', 'proc/sys/crypto/fips_enabled, fips-mode-setup --check', '1 where FIPS 140 is required', 'fips-mode-setup --enable and a reboot, where the site requires it.',
   [stig('RHEL-09-671010', 'RHEL 9 must enable FIPS mode.')], 'A fact, not a fault: only sites that require FIPS 140 need it.')
_c('S10', 'PAM accepts empty passwords', 'Medium', 'sec_ssh', 'etc/pam.d/system-auth, password-auth, sshd, login: nullok on pam_unix', 'no nullok',
   'authselect select <profile> without-nullok, or remove nullok from the pam_unix lines.', [cis('Ensure pam_unix does not include nullok')])
_c('S11', 'No lockout after failed logins', 'Low', 'sec_ssh', 'etc/pam.d/system-auth, password-auth: pam_faillock (pam_tally2 on RHEL 7)', 'present',
   'authselect enable-feature with-faillock', [cis('Ensure password failed attempts lockout is configured'), attack('T1110', 'Brute Force')])
_c('S12', 'PAM stack lets a login through or loads a module from an unusual place', 'High', 'sec_ssh', 'etc/pam.d/*: pam_permit as an auth rule that ends the stack, modules given by a path outside the security directories', 'none',
   'Compare the file with the package\'s (rpm -V pam, authselect check); a module nobody installed is a backdoor until shown otherwise.', [attack('T1556.003', 'Modify Authentication Process: Pluggable Authentication Modules')])
_c('S13', 'sshd offers no post-quantum key exchange', 'Low', 'sec_ssh',
   'sshd -T, else etc/ssh/sshd_config with its includes and the crypto policy\'s etc/crypto-policies/back-ends/opensshserver.config: KexAlgorithms; the openssh-server package of the package list',
   'a hybrid post-quantum key exchange is offered (mlkem768x25519-sha256, sntrup761x25519-sha512)',
   'OpenSSH 9.0 and later offer one by default: remove the KexAlgorithms line that leaves it out, or add mlkem768x25519-sha256 (OpenSSH 9.9 and later) or sntrup761x25519-sha512 to it. On RHEL the system crypto policy '
   'writes the list: RHEL 10.1 and later offer the hybrid under DEFAULT; RHEL 9\'s OpenSSH 8.7 has sntrup761x25519-sha512@openssh.com only through a custom subpolicy (key_exchange = +SNTRUP) and not in FIPS mode. '
   'An OpenSSH before 8.5 has none: the operating system needs the upgrade first.',
   [nist('4.1.2', 'Key Establishment')],
   'Readiness, not a sign of compromise and not a known break: the classical exchanges (ECDH, Diffie-Hellman) hold against today\'s computers. A session that is recorded now can be decrypted once a quantum computer '
   'that breaks them exists ("harvest now, decrypt later"), so it matters for what must stay secret for years. NIST deprecates the quantum-vulnerable key establishment after 2030 and disallows it '
   'after 2035; the OpenSSH client warns about a server without a post-quantum exchange from 10.1 on. What the server offers is what counts: the client\'s order chooses among it. Not judged: the signature algorithms '
   'of host and user keys (a recorded session is not at risk from them), a Match block, what the SSH clients on this host offer.')
_c('S14', 'sshd accepts SHA-1 or DSA signatures', 'Low', 'sec_ssh',
   'sshd -T, else etc/ssh/sshd_config with its includes, the crypto policy\'s etc/crypto-policies/back-ends/opensshserver.config and the defaults of the openssh-server package of the package list: '
   'HostKeyAlgorithms, PubkeyAcceptedAlgorithms (PubkeyAcceptedKeyTypes before OpenSSH 8.5), CASignatureAlgorithms, HostbasedAcceptedAlgorithms where host-based authentication is on, and the HostKey files',
   'no ssh-rsa (RSA with SHA-1) and no ssh-dss (DSA), as a key or as a certificate; no DSA host key',
   'Leave the lists to the system crypto policy (RHEL 9 and later: DEFAULT without the SHA1 subpolicy; RHEL 8: update-crypto-policies --set DEFAULT:NO-SHA1), or remove the names (HostKeyAlgorithms -ssh-rsa,ssh-dss and the same '
   'for PubkeyAcceptedAlgorithms and CASignatureAlgorithms). RSA keys stay: they sign with rsa-sha2-256 and rsa-sha2-512 since OpenSSH 7.2, only clients older than that need ssh-rsa. '
   'Replace a DSA host key or user key with an Ed25519 one (ssh-keygen -t ed25519) and remove its HostKey line.',
   [cis('Ensure system wide crypto policy disables sha1 hash and signature support'), nist('3', 'Digital Signatures', NIST_131A), nist('9', 'Hash Functions', NIST_131A)],
   'ssh-rsa is the RSA signature with SHA-1, not the RSA key: OpenSSH turned it off by default in 8.8 (in CASignatureAlgorithms in 8.2), DSA in 7.0, and removed DSA in 10.0; RHEL 8\'s DEFAULT policy still accepts ssh-rsa, '
   'RHEL 9 only under LEGACY or the SHA1 subpolicy (S8), RHEL 10 under none of its policies. Low: forging a signature takes a SHA-1 collision within one connection attempt. Medium for DSA (a 160-bit key with SHA-1, about 80 bits of security) and for '
   'ssh-rsa in CASignatureAlgorithms where TrustedUserCAKeys is set (a forged certificate can be prepared at leisure). An option that is not set is judged by what this OpenSSH accepts by default; '
   'where the crypto policy writes the list and neither it nor sshd -T is in the report, nothing is guessed. A DSA host key is told by its file\'s name: sos does not collect the keys. '
   'Not judged: a Match block, cert-authority lines of authorized_keys (not collected), what the SSH clients on this host accept.')
# 3. Processes & Persistence
_c('P1', 'Process running from a temporary directory', 'High', 'sec_persistence', 'ps: programs and scripts under /tmp, /var/tmp, /dev/shm', 'none',
   'Find out what started it (the parent in System > Processes, its unit); software that is installed does not run from a world-writable directory.', [attack('T1059', 'Command and Scripting Interpreter'), attack('T1105', 'Ingress Tool Transfer')])
_c('P2', 'Process named like a miner or an attack tool', 'High', 'sec_persistence', 'ps: program names, mining-pool (stratum) arguments and a miner\'s options', 'none',
   'Isolate the host and find how it got there; a miner is rarely the only thing an intruder left.', [attack('T1496', 'Resource Hijacking')])
_c('P3', 'Reverse shell or a shell with a network socket', 'High', 'sec_persistence', 'ps: shells wired to /dev/tcp, netcat or socat with a program; ss: a shell or netcat that owns a TCP socket', 'none',
   'A shell does not hold a network socket in normal use: look at the peer address in Network > Connections and at the parent process.', [attack('T1059.004', 'Command and Scripting Interpreter: Unix Shell')])
_c('P4', 'Process running a deleted or memory-only executable', 'Medium', 'sec_persistence', 'lsof: the txt entry of a process marked (deleted) or backed by memfd', 'none outside the package directories',
   'A binary deleted under /usr is an update waiting for a restart; one that ran from elsewhere and was removed, or that only ever existed in memory, was hidden on purpose.',
   [attack('T1070.004', 'Indicator Removal: File Deletion'), attack('T1620', 'Reflective Code Loading')], 'A memfd executable raises it to High.')
_c('P5', 'Process disguised as a kernel thread', 'High', 'sec_persistence', 'ps: a [bracketed] name with memory of its own (a kernel thread has none)', 'none',
   'A kernel thread has no address space: VSZ and RSS are 0. A process that only looks like one is hiding.', [attack('T1036.004', 'Masquerading: Masquerade Task or Service')])
# P6 (a suspicious cron job) is J1 now: Scheduled Jobs judges every place a job is scheduled, cron among them. The
# numbers of the other checks stay.
_c('P7', 'systemd unit from an unusual place', 'High', 'sec_persistence', 'systemctl status --all (the Loaded: path), etc/systemd/system/*.service (ExecStart)', 'units load from the systemd directories and start installed programs',
   'systemctl cat <unit>; a unit under /tmp or one that starts a program from a temporary directory is persistence.', [attack('T1543.002', 'Create or Modify System Process: Systemd Service')])
_c('P8', 'Library preloaded into every process', 'High', 'sec_persistence', 'etc/ld.so.preload (when collected), LD_PRELOAD in sos\'s environment and etc/environment', 'not set',
   'A preloaded library sees and changes what every program does: the usual way a userland rootkit hides. Check the library against its package.', [attack('T1574.006', 'Hijack Execution Flow: Dynamic Linker Hijacking')],
   'sos does not copy /etc/ld.so.preload by default: only the variable is judged then, and the note says so.')
_c('P9', 'Commands in rc.local', 'Low', 'sec_persistence', 'etc/rc.d/rc.local, etc/rc.local', 'only the stock lines',
   'Move what is needed into a unit; rc.local runs as root at every boot.', [attack('T1037.004', 'Boot or Logon Initialization Scripts: RC Scripts')], 'A command that downloads, decodes or runs from a temporary directory raises it to High.')
_c('P10', 'Kernel tainted by an unsigned, out-of-tree or forced module', 'Medium', 'sec_persistence', 'proc/sys/kernel/tainted; modinfo for the modules without a signer', 'no P, F, R, O or E taint',
   'Third-party drivers taint the kernel too: name the module (lsmod, modinfo) and confirm it is one you installed.', [attack('T1547.006', 'Boot or Logon Autostart Execution: Kernel Modules and Extensions'), attack('T1014', 'Rootkit')],
   'A force-loaded or force-unloaded module raises it to High.')
_c('P11', 'Installed program differs from its package', 'High', 'sec_persistence', 'rpm -Va: a changed digest on a file under /bin, /sbin, /usr/bin, /usr/sbin, /usr/lib*, /usr/libexec', 'no program modified',
   'rpm -qf <file>, then reinstall the package and find out what changed the file.', [attack('T1554', 'Compromise Host Software Binary'), stig('RHEL-09-214030', 'RHEL 9 must be configured so that the cryptographic hashes of system files match vendor values.')],
   'sos runs rpm -Va only when asked (-k rpm.rpmva=on).')
_c('P12', 'Package without a signature', 'Low', 'sec_persistence', 'sos_commands/rpm/package-data: the signature column', 'every package is signed',
   'rpm -qi <package>; install from repositories with gpgcheck=1.', [cis('Ensure gpgcheck is globally activated'), attack('T1195.002', 'Supply Chain Compromise: Compromise Software Supply Chain')])
_c('P13', 'Address space layout randomisation is off', 'Medium', 'sec_persistence', 'sysctl -a: kernel.randomize_va_space', '2', 'sysctl -w kernel.randomize_va_space=2 and a file in /etc/sysctl.d',
   [cis('Ensure address space layout randomization is enabled')])
# P14 and P15: the weaker signs of a miner beside P2's names (sec_persistence.py says what each is worth and why)
_c('P14', 'Outgoing connection to a mining pool port', 'Medium', 'sec_persistence',
   'ss / netstat: outgoing TCP connections to a public address on a port mining pools publish (3333, 14444 ...); ps and sos\'s package map for the program that holds it', 'none',
   'A port is a hint, not proof: look at the peer in Network > Connections and at the program in System > Processes. A miner also shows as load (P15) and often by its name or its arguments (P2).',
   [attack('T1496.001', 'Resource Hijacking: Compute Hijacking')],
   'Medium when the port is one little else uses and the program is not from a package; Low for one of the two. A port ordinary software uses too (4444, 5555, 6666, 7777, 8888, 9999) '
   'is listed only for a program that is not from a package. Listening sockets, incoming connections and peers on a private or loopback address are never listed; ss shows no host names, '
   'and a pool reached on 80 or 443 is not seen.')
_c('P15', 'Program from no package with high CPU usage', 'Low', 'sec_persistence',
   'ps: 80 % of a CPU or more with at least 5 minutes of CPU time, for a program no package owns (sos\'s pids_to_packages.json, else its path)', 'none',
   'Find out what it is and who started it (System > Processes). Builds, databases, JVMs and batch jobs installed outside a package meet this too: it is a place to look, not a verdict.',
   [attack('T1496.001', 'Resource Hijacking: Compute Hijacking')],
   'ps\'s %CPU is the CPU time divided by the time since the process started: an average over its life, not the load when sos ran (sos collects no top). A miner started late in a long-lived '
   'process stays below it. Kernel threads and packaged programs are left out by where the program comes from, never by its name; a process shown without a path is not judged.')
# P16 and P17: what an intruder who came in through a web application runs next (the system activity Microsoft Threat
# Intelligence describes for the ARTEX framework, 2026-11-25: a shell or a download tool started by a web server
# process, curl to rotating webhook.site addresses). sec_persistence.py says what is listed, what is left out and why.
_c('P16', 'Shell or tool running under a web server or database process', 'High', 'sec_persistence',
   'ps with parent PIDs (ps alxwww, else ps -elfL or the process plugin\'s ps axo captures) beside ps auxwwwm: a shell (sh, bash, dash, zsh), netcat, curl, wget, python3 or perl whose parent - directly, or through '
   'other shells - is httpd, apache2, nginx, lighttpd, php-fpm or php-cgi, a database server (mysqld, mariadbd, postgres) or an application runtime (java, node, the php command line)',
   'none',
   'Look at the process and its parent in System > Processes and at the requests of that moment in the web server\'s access log: a web server does not start a shell to serve a page. Until it is explained, treat it as '
   'a web shell or a command injection: find the script that was called (new .php, .jsp or .aspx files in the web root), and look at P3, P17, J2 and the audit log (A9).',
   [attack('T1505.003', 'Server Software Component: Web Shell'), attack('T1059.004', 'Command and Scripting Interpreter: Unix Shell'), attack('T1190', 'Exploit Public-Facing Application')],
   'High for a shell, netcat, curl or wget under a web server or a database server. Medium for python3 or perl there (CGI scripts and hooks run this way) and for anything under java, node or the php command line: '
   'build servers, schedulers and application frameworks start shells of their own - Microsoft\'s own query says to leave them out. Not listed, and counted in the note: a shell that is a direct child of the parent '
   'httpd process (a piped log written with "|$": requests are served by its children, never by the parent), the shell of PostgreSQL\'s archiver process (archive_command is a shell command) and a wsrep_sst_* script '
   'under mysqld or mariadbd (a Galera state transfer). Workers are never listed: an nginx worker under its master, a php-fpm pool process, a PostgreSQL backend, a JVM started by a JVM are not shells. '
   'ps is one moment: a command that ran for a second is rarely in it, so a pass is weak evidence. A process is named by its program, never by its command line.')
_c('P17', 'Process contacts a request-capture or tunnelling service', 'Medium', 'sec_persistence',
   'ps: command lines that name webhook.site, a RequestBin of Pipedream (*.m.pipedream.net), requestcatcher.com, an Interactsh server (oast.pro, oast.live, oast.site, oast.online, oast.fun, oast.me), '
   'Burp Collaborator (burpcollaborator.net, oastify.com), ngrok (its program or its domains), a Cloudflare quick tunnel (trycloudflare.com, cloudflared tunnel --url), serveo.net or localhost.run',
   'none',
   'Find out who started it and what it sent (the parent in System > Processes): these services hand anyone a public address that records every request or forwards it to a local port - what is needed to take data out '
   'of a network, to return the output of a command, or to reach a host from outside past the firewall. A developer testing a webhook uses them too; on a server nobody expects them.',
   [attack('T1102.002', 'Web Service: Bidirectional Communication'), attack('T1567.004', 'Exfiltration Over Web Service: Exfiltration Over Webhook'), attack('T1572', 'Protocol Tunneling')],
   'The same patterns make a scheduled job (J1), a unit (P7) and a line of rc.local (P9) suspicious. Only the service is named, never the address: the path of such an address is a token. A domain the service '
   'documents is matched as a host name; a tunnel under a domain of one\'s own, a self-hosted Interactsh or Collaborator server and a named Cloudflare tunnel (cloudflared tunnel run) are not seen.')
# 4. Scheduled Jobs: every place a job can be scheduled (parsers/sosreport/sec_jobs.py lists the jobs themselves)
_c('J1', 'Suspicious scheduled job', 'High', 'sec_jobs', 'the cron tables and scripts, anacrontab, every user\'s crontab, the commands the cron log shows, the services the systemd timers start',
   'no job that downloads and runs, decodes and runs, opens a shell to the network, or starts from a temporary or hidden directory',
   'Remove the job and find who wrote it (the file\'s owner and time on the host, the audit log); look at what it ran in the cron log and the journal.',
   [attack('T1053.003', 'Scheduled Task/Job: Cron'), attack('T1053.006', 'Scheduled Task/Job: Systemd Timers'), attack('T1053.002', 'Scheduled Task/Job: At')],
   'The former P6, for every source. What an at job runs is not in a sosreport: at jobs are J4.')
_c('J2', 'Crontab of a system account or an account that cannot log in', 'Medium', 'sec_jobs', 'var/spool/cron (var/spool/cron/crontabs on Debian) against etc/passwd: the UID and the shell of each crontab\'s owner',
   'only root and accounts that log in have a crontab',
   'crontab -l -u <account>, then crontab -r -u <account> unless the service really installs it; a web server\'s account with a crontab is what a web shell leaves behind.',
   [attack('T1053.003', 'Scheduled Task/Job: Cron')], 'A service that needs a job ships it in /etc/cron.d or as a timer, where its package owns it.')
_c('J3', 'Job of root runs a program from a user\'s home directory', 'Medium', 'sec_jobs', 'the jobs that run as root: the program\'s path against /home and the home directories of etc/passwd',
   'root runs only programs that root alone can change',
   'Move the program to a directory only root writes to (/usr/local/sbin) or run the job as that user: who owns the directory can replace the program and become root.',
   [attack('T1053', 'Scheduled Task/Job')])
_c('J4', 'at jobs are queued', 'Low', 'sec_jobs', 'atq and the listing of /var/spool/at (sos 4.12.1 and later)', 'an empty queue',
   'at -c <job> on the host shows what a job runs; atrm <job> removes it. at is rare on a server: a job nobody remembers queuing deserves a look.',
   [attack('T1053.002', 'Scheduled Task/Job: At')], 'sos does not copy the jobs themselves (they are shell scripts with the user\'s environment): what a job runs cannot be judged.')
_c('J5', 'cron is not restricted to authorised users', 'Low', 'sec_jobs', 'etc/cron.allow, etc/cron.deny', '/etc/cron.allow exists (or neither file: only root may use crontab)',
   'Create /etc/cron.allow with the accounts that may use crontab (root:root, mode 0600) and remove /etc/cron.deny.', [cis('Ensure crontab is restricted to authorized users')],
   'With /etc/cron.deny alone - the default of the package - every account that is not listed in it may install a crontab.')
_c('J6', 'at is not restricted to authorised users', 'Low', 'sec_jobs', 'etc/at.allow, etc/at.deny (sos 4.12.1 and later)', '/etc/at.allow exists (or neither file: only root may use at)',
   'Create /etc/at.allow with the accounts that may use at (root:root, mode 0600) and remove /etc/at.deny.', [cis('Ensure at is restricted to authorized users')])
_c('J7', 'Timer whose unit does not exist', 'Low', 'sec_jobs', 'the .timer units and what each activates, against the collected unit files, systemctl list-unit-files and systemctl show',
   'every timer activates a unit that exists',
   'systemctl cat <timer>; remove the timer or restore its unit. A timer left behind after its service was deleted points at something that was removed.',
   [attack('T1053.006', 'Scheduled Task/Job: Systemd Timers')])
_c('J8', 'Timer that no package ships: local, runtime or transient', 'Info', 'sec_jobs', 'the .timer units under etc/systemd/system, etc/systemd/user and run/systemd, and the transient timers of systemctl list-timers --all and systemctl status --all',
   'every timer comes from /usr/lib/systemd', 'systemctl cat <timer> and systemctl status <timer>: confirm who created it (an administrator, a configuration tool, systemd-run).',
   [attack('T1053.006', 'Scheduled Task/Job: Systemd Timers')], 'A fact, not a fault: packages install their timers under /usr/lib/systemd, so one elsewhere was made on this host. sos runs no rpm -qf: the directory is the evidence.')
_c('J9', 'Packaged job file differs from its package', 'Low', 'sec_jobs', 'rpm -Va: /etc/crontab, /etc/anacrontab, the files of /etc/cron.d and /etc/cron.{hourly,daily,weekly,monthly}, the .timer units and the units they activate',
   'no job file modified', 'rpm -qf <file> and rpm -V <package>; compare the file with the package\'s (rpm2cpio) and find out what changed it.',
   [stig('RHEL-09-214030', 'RHEL 9 must be configured so that the cryptographic hashes of system files match vendor values.'), attack('T1053', 'Scheduled Task/Job')],
   'sos runs rpm -Va only when asked (-k rpm.rpmva=on). A changed configuration file (/etc/crontab) is Low, a changed script or unit raises it to Medium.')
_c('J10', 'Unit of a timer can be changed by others than root', 'Medium', 'sec_jobs', 'the listing of /lib/systemd that sos records (ls -alZR): the owner and the mode of the .timer units and of the units they activate',
   'owned by root, writable by root only', 'chown root:root <unit> and chmod 0644 <unit>; whoever can write the unit runs a program as its user at the next run.',
   [attack('T1053.006', 'Scheduled Task/Job: Systemd Timers')], 'sos lists /lib/systemd only: the owner and the mode of the cron files, of /etc/systemd and of /var/spool/cron are not in a sosreport.')
# 5. SELinux & Audit
_c('A1', 'SELinux is not enforcing', 'High', 'sec_selinux', 'sestatus, etc/selinux/config', 'enabled and enforcing, in the configuration and now',
   'setenforce 1 and SELINUX=enforcing in /etc/selinux/config; from disabled the filesystem needs a relabel.', [cis('Ensure the SELinux mode is enforcing'), attack('T1685', 'Disable or Modify Tools')],
   'Permissive is Medium, disabled High.')
_c('A2', 'SELinux denials', 'Low', 'sec_selinux', 'var/log/audit/audit.log, else sos\'s ausearch capture: AVC denials by source domain', 'none',
   'A denial is SELinux stopping something: a mislabelled file, a missing boolean - or a confined service doing what it should not. ausearch -m avc and audit2why explain each.', [])
_c('A3', 'auditd is not running', 'Medium', 'sec_selinux', 'auditctl -s, else the process listing', 'enabled 1 or 2, a running auditd',
   'systemctl enable --now auditd', [cis('Ensure auditd service is enabled and active'), attack('T1685.004', 'Disable or Modify Tools: Disable or Modify Linux Audit System Log')])
_c('A4', 'No audit rules loaded', 'Low', 'sec_selinux', 'auditctl -l', 'rules that watch logins, identity files and privileged commands',
   'Install a rule set (/usr/share/audit-rules, or the CIS / STIG profile of scap-security-guide) and augenrules --load.', [cis('Ensure the running and on disk configuration is the same')])
_c('A5', 'Anomaly events in the audit log', 'Medium', 'sec_selinux', 'var/log/audit/audit.log*: ANOM_* records', 'none',
   'ausearch -m <type> -i shows each: a promiscuous interface, a crashed program, a login limit, a root transition.', [attack('T1040', 'Network Sniffing')],
   'Crashes alone (ANOM_ABEND) are Low.')
_c('A6', 'Failed authentications in the audit log', 'Medium', 'sec_selinux', 'var/log/audit/audit.log*: USER_AUTH and USER_LOGIN records with res=failed, per account and address', 'no account or address with 20 or more',
   'The audit log sees every PAM service, not only sshd: compare with Logins & Accounts.', [attack('T1110', 'Brute Force')])
_c('A7', 'Auditing switched off or its rules removed', 'Medium', 'sec_selinux', 'var/log/audit/audit.log*: CONFIG_CHANGE with audit_enabled=0 or op=remove_rule', 'none',
   'Who changed it is in the record (auid). An intruder turns auditing off before working.', [attack('T1685.004', 'Disable or Modify Tools: Disable or Modify Linux Audit System Log')])
_c('A8', 'SELinux switched to permissive while running', 'Medium', 'sec_selinux', 'var/log/audit/audit.log*: MAC_STATUS enforcing=0', 'none',
   'The record names who ran setenforce 0 (auid) and when.', [attack('T1685', 'Disable or Modify Tools')])
# A9 and A10: what the audit log shows of secret files being touched, and whether auditd watches the account files at
# all (sec_selinux.py). The kinds of files are the ones Microsoft's hunting query for ARTEX names (2026-11-25).
_c('A9', 'One program touched several kinds of secret files within minutes', 'Medium', 'sec_selinux',
   'var/log/audit/audit.log*: the PATH records of /etc/shadow, .env files, SSH private keys (id_rsa, id_ecdsa, id_ed25519), .aws/credentials, .azure/, .kube/config, .git-credentials, .pgpass, .my.cnf, '
   'wp-config.php and appsettings.json, with the program (exe), the login uid and the uid of the SYSCALL record of the same event',
   'no program with 3 or more kinds within 10 minutes',
   'ausearch -f <file> -i shows each event with its time and process. Find out what the program was started by; treat every secret it reached as disclosed: change the passwords and replace the keys.',
   [attack('T1552.001', 'Unsecured Credentials: Credentials In Files'), attack('T1003.008', 'OS Credential Dumping: /etc/passwd and /etc/shadow'), attack('T1552.004', 'Unsecured Credentials: Private Keys')],
   'An intruder with a foothold collects credentials first, and an automated one does it in seconds. The audit log holds a file access only where an audit rule asks for it: a rule with -p wa (what the CIS '
   'benchmark asks for, A10) records writes and attribute changes, not reads; reading /etc/shadow is recorded by a watch with r in its permissions, an open that is refused by the rules on unsuccessful file access. '
   'So a pass says that no recorded access matched, not that nothing was read; with no PATH record at all in the log the check is not judged. A record does not say whether a file was read or written: '
   '"touched" is all that is claimed, with how many of the accesses were refused. Backup and antivirus programs meet this too. Only the kind of file is shown, never a path.')
_c('A10', 'No audit rule watches the account files', 'Low', 'sec_selinux',
   'auditctl -l, else etc/audit/audit.rules and etc/audit/rules.d/*.rules: a rule on /etc/passwd, /etc/shadow, /etc/group, /etc/gshadow and /etc/security/opasswd that records writes and attribute changes '
   '(-w <file> -p wa, or -F path=<file> -F perm=wa)',
   'each of the five files has such a rule',
   'Add the rules (the benchmark\'s: -w /etc/shadow -p wa -k identity, and the same for the other four) to a file in /etc/audit/rules.d and run augenrules --load.',
   [cis('Ensure events that modify user/group information are collected')],
   'Without them a changed password hash or a new account leaves no audit record (A9 sees nothing either). The rules record writes: to see who reads /etc/shadow a watch needs r as well '
   '(-w /etc/shadow -p rwa), which the benchmark does not ask for and which is noisy on a host where many programs authenticate. The benchmark\'s recommendation also names /etc/nsswitch.conf, /etc/pam.conf '
   'and /etc/pam.d: not judged here. With no rules at all, A4 says so too.')
# A11 to A15: what the audit log recorded - commands, module loads, clock changes, the rule keys, and where the trail has
# holes (sec_selinux.py). Read for these: the kernel's kernel/auditsc.c and kernel/audit.c (the EXECVE, KERN_MODULE,
# TIME_INJOFFSET and TIME_ADJNTPVAL records; the messages about lost records), audit-userspace (lib/*_table.h for the
# system-call numbers of each architecture, lib/audit_logging.c for USER_CMD, src/auditd.c for DAEMON_END and
# DAEMON_ABORT), sudo's plugins/sudoers/linux_audit.c, ATT&CK's STIX data (v20.1) and cis_rhel9.yml. ATT&CK has no
# technique for changing the system clock (T1070.006, Timestomp, is about a file's times): A13 cites the benchmark only.
_c('A11', 'Suspicious command in the audit log', 'High', 'sec_selinux',
   'var/log/audit/audit.log*: the commands of the EXECVE records (where an audit rule records execve) and of sudo\'s USER_CMD records, against the patterns that make a scheduled job suspicious (J1)',
   'no command that downloads and runs, decodes and runs, opens a shell to the network, contacts a request-capture or tunnelling service, or starts from a temporary or hidden directory',
   'ausearch -m EXECVE,USER_CMD -i shows each command with its time, its process and its parent. Find out who ran it (the login uid stays the same through su and sudo) and what followed; '
   'look at P1, P3, P17 and J1 for what is still there.',
   [attack('T1059.004', 'Command and Scripting Interpreter: Unix Shell'), attack('T1548.003', 'Abuse Elevation Control Mechanism: Sudo and Sudo Caching'), cis('Ensure actions as another user are always logged')],
   'The process listing is one moment; the audit log is the commands that ran since its first line - where they are recorded at all. The kernel writes an EXECVE record only for a rule that names execve '
   '(the benchmark\'s rule records commands run as another user); sudo writes a USER_CMD record of its own for every command, rules or not. With neither in the log the check is not judged; with sudo\'s records '
   'alone the note says that only those were seen. One record is one program: a pipeline shows only where a shell was given it as one argument (sh -c "curl ... | sh"). '
   'A command line is never shown - an argument can hold a password or a token: the program, the reason, who and when are.')
_c('A12', 'Kernel module loaded from a login session or with insmod', 'Low', 'sec_selinux',
   'var/log/audit/audit.log*: KERN_MODULE records with the SYSCALL record of the same event (init_module, finit_module by the architecture\'s numbers): the module, the program and the login uid',
   'modules are loaded by the system itself (udev, systemd, a service) with modprobe',
   'modinfo <module> on the host shows its file and its signer; lsmod whether it is still loaded. A module nobody installed is a rootkit until shown otherwise: compare with P10 (the kernel\'s taint).',
   [attack('T1547.006', 'Boot or Logon Autostart Execution: Kernel Modules and Extensions'), attack('T1014', 'Rootkit'), cis('Ensure kernel module loading unloading and modification is collected')],
   'Low for a module someone loaded by hand with modprobe (an administrator does that); Medium for insmod or the init_module call, which load a file from anywhere instead of the kernel\'s module directory. '
   'What the system loaded itself is counted and named in the note, not listed. Recorded only where an audit rule names the module calls (the benchmark\'s kernel_modules rule) and only after the rules were '
   'loaded: the modules of early boot are not in the log. Without such a rule and without a record the check is not judged.')
_c('A13', 'System clock changed by something other than a time service', 'Low', 'sec_selinux',
   'var/log/audit/audit.log*: TIME_INJOFFSET and TIME_ADJNTPVAL records and successful settimeofday, clock_settime and stime calls, by the program of the same event',
   'only chronyd, ntpd, systemd-timesyncd or a PTP service adjust the clock',
   'ausearch -m TIME_INJOFFSET,TIME_ADJNTPVAL -i shows each change. A clock that was set back makes the times of every log after it misleading: read the logs around the change by their order, not their time.',
   [cis('Ensure events that modify date and time information are collected')],
   'Setting the clock by hand (date -s, timedatectl set-time, which shows as systemd-timedated) is an administrator\'s act and Low; it is listed because it changes what every timestamp after it means. '
   'The step is shown where the kernel recorded it (TIME_INJOFFSET, kernel 5.2 and later). A read of the clock\'s state (adjtimex without a change) is not a change and not counted. The kernel writes these records '
   'only where system calls are audited: with no system-call record in the log the check is not judged. ATT&CK has no technique for this (Timestomp is about a file\'s times).')
_c('A14', 'Events recorded under the audit rules\' keys', 'Info', 'sec_selinux',
   'var/log/audit/audit.log*: the key= of every SYSCALL record (identity, perm_mod, privileged, logins, actions, modules, scope ...): the number of events, the programs and the login uids',
   'nothing to review: no event was recorded under a key',
   'ausearch -k <key> -i shows the events of one key. Start with the keys of the account files (identity), of sudoers (scope) and of the audit configuration itself.',
   [],
   'A review aid, not a fault: the keys are the names the rules\' author gave to what should be looked at, and the counts say where to look first - a key with events by a login uid that should not be there, '
   'or by a program nobody expects. At most 200 keys, with the 50 most frequent programs and login uids of each.')
_c('A15', 'Gaps in the audit trail', 'Medium', 'sec_selinux',
   'var/log/audit/audit.log*: DAEMON_ABORT, DAEMON_ERR and DAEMON_END records; auditctl -s: the lost counter; dmesg: the kernel\'s messages about dropped audit records',
   'the audit daemon was only ever stopped by systemd, and no record was lost',
   'A stop by a signal names its sender (the pid and the login uid). For lost records raise the backlog (audit_backlog_limit= on the kernel command line, -b in the rules) or record less; '
   'what happened in a gap is in no log: look at the other logs for that time.',
   [attack('T1685.004', 'Disable or Modify Tools: Disable or Modify Linux Audit System Log'), cis('Ensure audit_backlog_limit is sufficient')],
   'Medium for a daemon that was ended by a signal systemd did not send or that aborted; Low when records were only lost (a backlog too small for a burst, often at boot). A stop by systemd - pid 1: a shutdown, '
   'a reboot, a restart of the service - is counted in the note, not listed. A7 is the rules being removed and auditing being switched off, A3 whether the daemon ran when sos did; this check is the time between. '
   'The lost counter counts since boot or its last reset; sos copies dmesg, where the kernel\'s complaints are (the ring buffer: old ones may have scrolled out).')
# 6. Firewall & Exposure
_c('F1', 'No firewall is active', 'High', 'sec_firewall', 'firewall-cmd --state, nft list ruleset, iptables -vnxL', 'firewalld running, or a rule set with an input chain',
   'systemctl enable --now firewalld', [cis('Ensure a single firewall configuration utility is in use'), attack('T1686', 'Disable or Modify System Firewall')])
_c('F2', 'Firewall accepts everything', 'Medium', 'sec_firewall', 'firewall-cmd --list-all-zones (an active zone with target ACCEPT), else the input chain\'s policy', 'the default is to drop or reject',
   'Move the interface out of the trusted zone, or set the input policy to drop and allow what is needed.', [cis('Ensure firewalld drops unnecessary services and ports'), cis('Ensure nftables default deny firewall policy'), attack('T1686', 'Disable or Modify System Firewall')])
# F3 (services listening on every interface) is not a check: it is true of nearly every server. Network > Connections
# says it as a fact; the numbers of the other checks stay.
_c('F4', 'Insecure service exposed on every interface', 'High', 'sec_firewall', 'ss / netstat: telnet, rsh, FTP, TFTP, the Docker API, databases and caches bound to 0.0.0.0, :: or *', 'none',
   'Stop the service or bind it to localhost; a clear-text login or an API without authentication must not be reachable.', [cis('Ensure ftp server services are not in use'), cis('Ensure telnet server services are not in use'), cis('Ensure tftp server services are not in use'), attack('T1021', 'Remote Services')])
_c('F5', 'Kernel accepts source-routed packets or has SYN cookies off', 'Low', 'sec_firewall', 'sysctl -a: net.ipv4.conf.all.accept_source_route, net.ipv4.tcp_syncookies', '0 and 1',
   'sysctl -w net.ipv4.conf.all.accept_source_route=0 net.ipv4.tcp_syncookies=1', [cis('Ensure source routed packets are not accepted'), cis('Ensure tcp syn cookies is enabled')])
_c('F6', 'Interface in promiscuous mode', 'Low', 'sec_firewall', 'ip -d link: the PROMISC flag', 'none outside bridges',
   'Set by hand (ip link set promisc on) or by a capture tool that did not clean up; a bridge port is promiscuous by design and not listed.', [attack('T1040', 'Network Sniffing')])


# 7. Web Server TLS (parsers/sosreport/sec_tls.py): the TLS a web server or proxy offers, outside SSH. A block of its
# own - the page, what it cites and its checks. Read for these: NIST SP 800-52 Rev. 2 itself (3.1, 3.3.1, 3.4.1.1,
# 3.7), RFC 8996, mod_ssl's, nginx's, HAProxy's and OpenSSL's own documentation and
# source, and the CentOS Stream packages of httpd, nginx and haproxy (what "not set" means on RHEL). The CIS Apache
# HTTP Server and CIS NGINX benchmarks and the Apache STIG are not cited: no public source to check a number against.
AREAS['sec_tls'] = 'Web Server TLS'
NIST_TLS = 'NIST SP 800-52 Rev. 2'      # Guidelines for the Selection, Configuration, and Use of TLS Implementations (August 2019)
RFC = 'RFC'
# what the reference column shows for a source that is neither the benchmark, the STIG, ATT&CK nor NIST IR 8547
SHORT_SOURCES = ((NIST_TLS, 'SP 800-52r2'), (RFC, 'RFC'))


def nist_tls(section, title):
    """'NIST SP 800-52 Rev. 2 3.1 (Protocol Version Support)'."""
    return f"{NIST_TLS} {section} ({title})"


def rfc(number, title):
    """'RFC 8996 (Deprecating TLS 1.0 and TLS 1.1)'."""
    return f"{RFC} {number} ({title})"


_c('T1', 'Web server accepts SSL 3.0, TLS 1.0 or TLS 1.1', 'Medium', 'sec_tls',
   'httpd: SSLProtocol of every virtual host with SSLEngine on (etc/httpd, etc/apache2, with the files they include); nginx: ssl_protocols of every server that listens with ssl (nginx -T, else etc/nginx/nginx.conf '
   'with the files it includes); HAProxy: ssl-min-ver and force-* of every bind line with ssl and of ssl-default-bind-options (etc/haproxy/haproxy.cfg, conf.d)',
   'TLS 1.2 and TLS 1.3 only',
   'httpd: SSLProtocol -all +TLSv1.2 +TLSv1.3. nginx: ssl_protocols TLSv1.2 TLSv1.3. HAProxy: ssl-min-ver TLSv1.2. On RHEL 8 and later, removing the line leaves the versions to the system crypto policy '
   '(update-crypto-policies --show).',
   [nist_tls('3.1', 'Protocol Version Support'), rfc('8996', 'Deprecating TLS 1.0 and TLS 1.1')],
   'SSL 3.0 raises it to High. Judged as configured: mod_ssl\'s "all" stands for every version from TLS 1.0 up ("all -SSLv3" leaves TLS 1.0 and 1.1 on), a name without + or - replaces what was set before it. '
   'A line that names the versions overrides the crypto policy\'s minimum version (RHEL\'s mod_ssl and nginx set the minimum from the line); whether a client can then really negotiate TLS 1.0 also depends on '
   'OpenSSL\'s security level (OpenSSL 3 refuses TLS 1.0 and 1.1 at level 1 and above). A setting that is not there is not a violation: on RHEL the system crypto policy decides (S8). Mozilla\'s server-side TLS '
   'guidelines (version 6.0) ask for the same in their intermediate configuration. Not judged: SSLOpenSSLConfCmd, a <Directory> or <If> section, which virtual host of several on one address a client without SNI '
   'gets, nginx\'s mail servers, the proxy side (SSLProxyProtocol, proxy_ssl_protocols, HAProxy\'s server lines), HSTS (an application\'s header, often set elsewhere).')
_c('T2', 'Web server offers weak cipher suites', 'Medium', 'sec_tls',
   'httpd: SSLCipherSuite; nginx: ssl_ciphers; HAProxy: ciphers of a bind line and ssl-default-bind-ciphers - of the same TLS servers as T1',
   'no RC4, 3DES, DES, IDEA, RC2, MD5, export, NULL or anonymous suite; PROFILE=SYSTEM or no line at all on RHEL',
   'Leave the list to the system crypto policy (httpd: SSLCipherSuite PROFILE=SYSTEM, nginx: ssl_ciphers PROFILE=SYSTEM, HAProxy: ssl-default-bind-ciphers PROFILE=SYSTEM - what the RHEL packages ship) '
   'or name AEAD suites with forward secrecy only (ECDHE with AES-GCM or CHACHA20-POLY1305).',
   [nist_tls('3.3.1', 'Cipher Suites')],
   'A suite without encryption (NULL, eNULL), without authentication (aNULL, ADH, AECDH; ALL includes them unless !aNULL follows) or of export grade raises it to High; @SECLEVEL=0 is listed too. The list is read the way OpenSSL '
   'reads it: !name removes for good, -name removes what was added before it, +name only reorders. mod_ssl always appends !aNULL:!eNULL:!EXP. Only names that are written are judged - what a keyword such as HIGH or DEFAULT '
   'stands for depends on the OpenSSL build (the 56-bit LOW suites are gone since OpenSSL 1.1.0). A list that is not set, or set to PROFILE=SYSTEM, is not a violation: OpenSSL\'s default applies, which on RHEL is the system '
   'crypto policy\'s (S8); nginx\'s own default is HIGH:!aNULL:!MD5. Not judged: CBC suites with SHA-1 (NIST SP 800-52 Rev. 2 still allows them), the TLS 1.3 suites (all of them are AEAD), the order of the list.')
_c('T3', 'httpd turns TLS compression or insecure renegotiation on', 'Medium', 'sec_tls',
   'httpd: SSLCompression and SSLInsecureRenegotiation of every virtual host with SSLEngine on', 'off, the default of both',
   'Remove the lines (SSLCompression off, SSLInsecureRenegotiation off).',
   [nist_tls('3.7', 'Compression Methods'), nist_tls('3.4.1.1', 'Renegotiation Indication')],
   'TLS compression leaks what is sent beside a secret (CRIME); insecure renegotiation lets an attacker in the middle put a request of his own before the client\'s (CVE-2009-3555). Judged as configured: at '
   'OpenSSL\'s security level 2 and above compression stays off whatever the line says. nginx and HAProxy have no switch for either.')


# 8. Web Access Logs (parsers/sosreport/sec_web.py): what the access logs of a web server say about who probed it. A
# block of its own - the page and its checks. Read for these: Microsoft Threat Intelligence, "What defenders need to
# know about ARTEX, the agentic AI framework threat actors abuse" (2026-11-25): the two user agents of ARTEX and the
# thresholds of its Sentinel query (100 distinct paths and 50 client errors from one address in one minute); the tools'
# own sources for the user agent each sends by default; OWASP CRS's list of scanner user agents (regex-assembly/913100.ra);
# sos's apache, nginx and haproxy plugins for which logs a sosreport holds; ATT&CK's STIX data (v20.1).
AREAS['sec_web'] = 'Web Access Logs'
_c('W1', 'Requests from a scanning or attack tool in the web access logs', 'Low', 'sec_web',
   'the access logs sos copied (var/log/httpd/access_log and ssl_access_log, var/log/apache2/*access.log, var/log/nginx/access.log, their rotations when sos ran with --all-logs): the user agent of each request '
   'against the two ARTEX sends by default (artex-enrich/, norma/) and the ones scanners announce themselves with (sqlmap, Nmap Scripting Engine, Nuclei, Nikto, masscan, zgrab, gobuster, ffuf, feroxbuster, Wfuzz, '
   'DirBuster, WPScan, Hydra, Nessus, OpenVAS, WhatWeb, commix)',
   'no request with such a user agent',
   'Look at what the address asked for and what it was answered (the access log, by its address): a scan that only met 404 and 403 found nothing; a 200 on an administration page, an upload or a login deserves a '
   'closer look, and so does anything in P16, P17 or A9 at the same time. Block the address or put a rate limit in front of the application.',
   [attack('T1595.002', 'Active Scanning: Vulnerability Scanning'), attack('T1595.003', 'Active Scanning: Wordlist Scanning'), attack('T1190', 'Exploit Public-Facing Application')],
   'Low: a web server on the internet is scanned every day, and a tool that announces itself is the careless kind. Medium when ARTEX\'s own user agent is among them, from a public address: it is the mark of an '
   'agent that goes on to exploit what it finds. Info when every such address is private or loopback - a vulnerability scanner of one\'s own is common, and it is still listed. A user agent is whatever the client '
   'sends: Microsoft notes that the actors change it, so a pass says little (W2 looks at behaviour). The defaults of ordinary clients (curl, Wget, python-requests, Go-http-client, headless Chrome) are not listed: '
   'monitoring and automation send them too. Shown: the address, the tool, the number of requests, the time range and the status codes - never a URL (a query string can hold a token). HAProxy\'s log has no user '
   'agent unless a capture was configured: it is read for W2 only.')
_c('W2', 'Burst of requests for many different paths from one address', 'Medium', 'sec_web',
   'the same access logs, and var/log/haproxy.log: per client address and minute, the number of distinct paths (without their query strings) and of answers with a 4xx status',
   'no address with 100 or more distinct paths and 50 or more 4xx answers in one minute',
   'Look at the minutes named in the access log: which paths were answered with 200, and what followed from the same address. Rate limiting and a web application firewall slow this down; a path that answered '
   'is what the scan was looking for.',
   [attack('T1595.003', 'Active Scanning: Wordlist Scanning'), attack('T1595.002', 'Active Scanning: Vulnerability Scanning')],
   'The thresholds are the ones of Microsoft\'s query for ARTEX activity: the pattern stays when the user agent is changed. Low when every such address is private or loopback (a scanner of one\'s own; still '
   'listed). Behind a reverse proxy or a load balancer every request comes from the proxy\'s address unless the log format records the client: such a log shows one busy private address. '
   'sos copies the current log only, and at most 25 MB of it (the end of a larger one), unless it ran with --all-logs: the range of the logs is in the note. A log in a format of the site\'s own is not read.')


# 9. Brute force beyond one address (parsers/sosreport/sec_logins.py, L11-L14): the forms of password guessing that
# L1's count per address does not see. A block of its own. Read for these: ATT&CK's STIX data (v20.1: T1110.001,
# T1110.003, T1110.004), cis_rhel9.yml (5.3.3.1.1), linux-pam (modules/pam_faillock/pam_faillock.c and main.c for the
# log lines and the output of `faillock`; modules/pam_unix/support.c for "authentication failure; ... rhost="), sos
# (report/plugins/pam.py runs `faillock` and copies /etc/security; logs.py copies the files rsyslog.conf names -
# /var/log/maillog among them; vsftpd.py and cockpit.py copy no log), Postfix (src/smtpd/smtpd_sasl_glue.c), Dovecot
# (src/login-common/client-common.c, 2.3 and main), vsftpd (sysdeputil.c: PAM_RHOST) and cockpit (src/session/session.c).
_c('L11', 'One account attacked from many addresses', 'Medium', 'sec_logins',
   'var/log/secure, else the journal: sshd\'s failed logins per account and source address, leaving out the addresses L1 lists',
   'no account with 20 or more failures from 5 or more addresses that each stay below L1\'s 20',
   'Blocking addresses does not help against this: turn password logins off for the account (keys, AllowUsers), make sure a lockout is configured (S11), and look for a login that followed (L2, L9).',
   [attack('T1110.001', 'Brute Force: Password Guessing'), attack('T1110.004', 'Brute Force: Credential Stuffing'), cis('Ensure password failed attempts lockout is configured')],
   'A guesser who spreads the attempts over many addresses stays under every per-address limit - L1\'s, fail2ban\'s, a firewall\'s. The thresholds are this check\'s own: 20 failures is L1\'s number, '
   '5 addresses is more than a person with a laptop, a phone and a VPN. Medium for an account that exists; Low when every such name is one sshd calls an invalid user (the internet\'s background noise: root, admin, '
   'test from everywhere). At most 64 addresses are counted for an account and 5,000 accounts; the rest is counted, not named.')
_c('L12', 'One address tried many accounts', 'Medium', 'sec_logins',
   'var/log/secure, else the journal: the distinct account names in sshd\'s "Failed ...", "Invalid user ..." and closed pre-authentication lines of one source address',
   'no address with 10 or more accounts',
   'Block the address; check that none of the names is an account with a weak or default password, and whether a login followed from it (L2).',
   [attack('T1110.003', 'Brute Force: Password Spraying'), cis('Ensure password failed attempts lockout is configured')],
   'Spraying tries one or two passwords on many accounts, so no account sees enough failures to be locked and the address may stay under L1\'s 20. The threshold is this check\'s own: 10 names is more than the '
   'accounts one person has on a host. Low when not one of the names is an account of this host (/etc/passwd; without it Medium). The names are not shown: people type passwords into the name field. '
   'An address that L1 lists too says so. At most 64 names are counted for an address and 5,000 addresses.')
_c('L13', 'Accounts locked after failed logins', 'Low', 'sec_logins',
   'the output of `faillock` (sos_commands/pam/faillock) against deny of etc/security/faillock.conf or the pam_faillock lines of etc/pam.d; var/log/secure, else the journal: pam_faillock\'s '
   '"Consecutive login failures for user ... account temporarily locked" and "User ... is temporarily locked out" lines',
   'no account has reached the limit',
   'faillock --user <account> shows the failures with their sources, faillock --user <account> --reset unlocks. A lock is the control working: find out who tried (L1, L11, L12) before unlocking.',
   [attack('T1110', 'Brute Force'), cis('Ensure password failed attempts lockout is configured')],
   'Low: somebody failed often enough to be locked out - a user who forgot a password, or a guesser. `faillock` lists the failures that still count ("V"); an account is locked when they reach deny (3 unless set) '
   'until unlock_time has passed since the last, which a report cannot tell: "locked when sos ran unless the unlock time had passed" is what is said. root is only locked with even_deny_root. '
   'Not applicable where pam_faillock is not in the PAM stack (S11 says so). sos\'s pam plugin runs `faillock`; /var/run/faillock itself is not copied.')
_c('L14', 'Many failed logins to a service other than SSH from one address', 'Medium', 'sec_logins',
   'var/log/secure, else the journal: PAM\'s "authentication failure; ... rhost=" lines of every service but sshd (vsftpd, cockpit, dovecot ...); var/log/maillog (mail.log), else the journal: Dovecot\'s '
   '"auth failed, N attempts" and Postfix\'s "SASL ... authentication failed" lines; the web access logs: answers 401 and 403 per address and minute',
   'no service and address with 20 or more failures (web: 20 or more answers 401 or 403 in one minute)',
   'Block the address or put a limit in front of the service (fail2ban, Dovecot\'s auth_failure_delay and login limits, Postfix\'s smtpd_client_auth_rate_limit); a mail or FTP password is often a login password too: '
   'check L2 for the same account.',
   [attack('T1110.001', 'Brute Force: Password Guessing'), attack('T1110.003', 'Brute Force: Password Spraying')],
   'L1 counts sshd only; the same guessing goes on against every service that takes a password. Counted per service and address; a service that both logs show (Dovecot) is counted once, by the larger number. '
   'sos copies no log of vsftpd\'s or cockpit\'s own: their failures are PAM\'s lines in the secure log. The mail log is in a sosreport when rsyslog.conf names it (sos\'s logs plugin copies the files it names). '
   'For the web: 401 is a refused login; 403 is counted with it because login forms and management interfaces answer so too - a scanner that meets many 403 shows here and in W2. '
   'Not applicable when the package list shows none of dovecot, postfix, vsftpd, cockpit or a web server; an installed service whose log is not in the report is named in the note as not judged, '
   'and with none of the logs the check is not judged.')



# ---------------------------------------------------------------- the report's files

class Report:
    """The files of one sosreport, by their path in the report. Nothing is read until a check asks."""

    def __init__(self, directory):
        self.directory = directory
        self.root = report_root(directory)

    def path(self, rel):
        return os.path.join(self.root, rel)

    def has(self, rel):
        return reportfs.isfile(self.path(rel))

    def has_dir(self, rel):
        """True when the report holds this directory (sos copies a directory it was told to even when it is empty)."""
        return reportfs.isdir(self.path(rel))

    def first(self, *rels):
        """The first of these that is a file (its relative path), or None."""
        for rel in rels:
            if self.has(rel):
                return rel
        return None

    def glob(self, pattern):
        """The files that match, sorted, relative to the report; never one outside it."""
        base = glob.escape(self.root)
        out = []
        for p in sorted(reportfs.glob(os.path.join(base, pattern))):
            if reportfs.isfile(p) and not os.path.islink(p):
                out.append(os.path.relpath(p, self.root))
        return out

    def text(self, rel, max_bytes=1 << 20):
        """A small file's text ('' when missing); at most max_bytes of it."""
        try:
            with open_text(self.path(rel)) as f:
                return f.read(max_bytes)
        except (OSError, EOFError, ValueError):
            return ''

    def lines(self, rel):
        """A file's lines as a stream (gz / xz / bz2 or plain): bounded memory whatever its size."""
        try:
            with open_text(self.path(rel)) as f:
                for line in f:
                    yield line.rstrip('\n')
        except (OSError, EOFError, ValueError):
            return

    def signature(self, rels):
        """What identifies these files' content without reading it: (path, size, mtime) of each."""
        out = []
        for rel in rels:
            try:
                st = reportfs.stat(self.path(rel))
                out.append((self.path(rel), st.st_size, st.st_mtime_ns))
            except OSError:
                out.append((self.path(rel), -1, 0))
        return tuple(out)


_SCANS = {}
SCANS_MAX = 12


def scan_once(kind, report, rels, compute):
    """compute() once per set of files as they are now (a log scan shared by the pages that read it)."""
    key = (kind, report.signature(rels))
    if key not in _SCANS:
        while len(_SCANS) >= SCANS_MAX:
            _SCANS.pop(next(iter(_SCANS)))
        _SCANS[key] = compute()
    return _SCANS[key]


# ---------------------------------------------------------------- links to the Log Viewer
#
# A check that read a log links to that log, not to whatever the Log Viewer selects by itself (the journal): the query
# is the viewer's cross-link (diagnostics-ui.js, diagLogView.applyQuery) - sources=<names>[&from=<time>&to=<time>][&q=<term>]. A name is a
# file as the viewer lists it (its path under var/log), * for any run of characters: "audit/audit.log*" is the audit
# log and its rotations. "else:default" ends every list: a report whose viewer lists none of the files opens the
# default selection instead and says so. The term is what the viewer's search matches - plain text over the line as
# the viewer shows it (an audit record is shown as "[TYPE] fields", so a record type is searched by its bare name;
# several terms separated by commas are any-of).
AUDIT_LOG = ('audit/audit.log*',)
AUTH_LOG = ('secure*', 'auth.log*')
MAIL_LOG = ('maillog*', 'mail.log*')


def log_source(rel):
    """The Log Viewer's name of a report file: its path under var/log."""
    return rel[len('var/log/'):] if rel.startswith('var/log/') else rel


def log_query(sources, term='', window=None):
    """The Log Viewer cross-link that selects `sources` (viewer names, * allowed; the default selection when the
    report lists none of them), opens them at `window` (at(); before the term, as the viewer reads the link) and
    searches for `term`."""
    names = [s for s in dict.fromkeys(sources) if s and ',' not in s]
    return 'sources=' + quote(','.join(names + ['else:default']), safe='') + at_query(window) + (('&q=' + quote(term, safe='')) if term else '')


def log_action(label, sources, term, what):
    """A check's quick action that opens `what` (the log's name in words) in the Log Viewer, searched for `term`."""
    return {'label': label, 'tab': 'log_collection', 'sub_tab': 'log_viewer', 'query': log_query(sources, term),
            'title': f"Log Collection > Log Viewer: {what}" + (f", searched for {term}" if term else '')}


# A link that lands on the event: the window of the Log Viewer's cross-link (from / to, to the second, the end
# exclusive - diagnostics-ui.js setWindow) around the time the row states. The times are the ones the viewer's
# Timestamp column shows for that log, never a converted one (parsers/log_window.py, THE TIME ZONE): a syslog or
# access-log line's own clock as written; an audit.log stamp (an epoch) as the local time of the machine the backend
# runs on (audit_clock) - whatever zone the row's own words name the time in.
def at(first, last=None, note=''):
    """The window of a row's link: the second of `first`, or every second from `first` through `last` (naive
    datetimes on the viewer's clock, in either order); None without a time. note: what the window is when the row
    stands for more than it shows ("the last of 3 runs")."""
    if first is None:
        return None
    last = last or first
    first, last = min(first, last).replace(microsecond=0), max(first, last).replace(microsecond=0)
    return {'from': first.isoformat(), 'to': (last + timedelta(seconds=1)).isoformat(), 'note': note}


def at_text(window):
    """The window in words, for a link's title: its last second is named, not the exclusive end."""
    first, last = datetime.fromisoformat(window['from']), datetime.fromisoformat(window['to']) - timedelta(seconds=1)
    if first == last:
        words = f"the second {first:%Y-%m-%d %H:%M:%S}"
    else:
        words = f"{first:%Y-%m-%d %H:%M:%S} to {last:%H:%M:%S}" if first.date() == last.date() else f"{first:%Y-%m-%d %H:%M:%S} to {last:%Y-%m-%d %H:%M:%S}"
    return words + (f" ({window['note']})" if window.get('note') else '')


def at_query(window):
    return f"&from={quote(window['from'], safe=':')}&to={quote(window['to'], safe=':')}" if window else ''


def audit_clock(epoch):
    """An audit record's time (msg=audit(<epoch>...)) as the Log Viewer shows it: the local time of the machine the
    backend runs on (log_viewer.AuditLogParser). None for no time."""
    try:
        return datetime.fromtimestamp(int(epoch)) if epoch else None
    except (ValueError, OverflowError, OSError):
        return None


def syslog_clock(report):
    """f(stamp) -> the time of a syslog line's stamp ("Oct 12 03:18:30", or an ISO one) as the Log Viewer reads it -
    the year from the report's `date` capture, as the journal parser takes it - or None for a stamp that is none."""
    from parsers.sosreport import log_viewer
    taken = log_viewer.report_capture_time(report.path('date'))
    year = taken.year if taken else None

    def clock(stamp):
        return log_viewer.parse_journal_ts(str(stamp or ''), year, taken) if stamp else None
    return clock


def access_clock(stamp):
    """An access log's time ("12/Oct/2026:03:10:00 +0000", or cut to the minute) as the Log Viewer shows it: the
    line's own clock, its offset dropped (log_viewer.AccessLogParser). None for another form."""
    stamp = str(stamp or '').split(' ')[0].split('.')[0]
    for form in ('%d/%b/%Y:%H:%M:%S', '%d/%b/%Y:%H:%M'):
        try:
            return datetime.strptime(stamp, form)
        except ValueError:
            continue
    return None


def log_link(label, sources, term, what, aria='', window=None):
    """The same as an item's link. window: at()'s, for a link that opens the log at a time."""
    title = f"Log Collection > Log Viewer: {what}" + (f", searched for {term}" if term else '') + (f", {at_text(window)}" if window else '')
    return _kinds.link(label, 'log_viewer', tab='log_collection', query=log_query(sources, term, window), title=title, aria=aria)


# The Found table's Logs column: "Open logs" per log the item was read from, when the Log Viewer lists that file -
# never a link to a file it cannot open (a configuration file, a command's output, var/log/cron, a compressed
# rotation). The link searches for what the item's What names, when that is a term every line the item counts holds;
# where What names none, for the item's Name when that is one address or one account's or group's name and nothing else;
# a check that knows better names the term itself (item(term=)). A row that states a time opens the log at that time
# (item(at=), see at() above): the window with the term, so the link lands on the event, not on the whole log.
OPEN_LOGS = 'Open logs'
_MORE = re.compile(r'(?: …| and \d+ more)$')
_ADDRESS = re.compile(r'[0-9A-Fa-f:.]{3,}')
_ACCOUNT = re.compile(r'[a-z_][a-z0-9_.-]{0,30}\$?')        # a user name as useradd takes it, a machine account's $ too
# What's wordings that name such a term: (the pattern, how the log writes it)
_TERMS = ((re.compile(r'\(the program ([\w.+@/-]+)\)'), '{}'),                   # A2, A5: comm= of the counted records
          (re.compile(r'^[\d,]+ failed logins to ([\w.+@-]+)$'), '{}'),            # L14: the service, in PAM's and the mail services' lines
          (re.compile(r'^by the login uid (\d+)$'), 'auid={}'))                    # A7, A8: the record's own field


def log_term(what):
    """The term a Log Viewer link searches for, from an item's What: the one address it names, the program or service
    it names, the login uid of the one record it is. '' when What only describes (a count, a time, a judgement):
    the log then opens unfiltered - a guessed term would hide lines. The viewer's search is plain text, not a
    pattern, and a comma separates alternatives there: a term with one is not used."""
    what = str(what or '')
    found = set()
    for token in _ADDRESS.findall(what):
        token = token.strip('.:')
        try:
            ipaddress.ip_address(token)
        except ValueError:
            continue
        found.add(token)
    terms = [form.format(m.group(1)) for rx, form in _TERMS for m in [rx.search(what)] if m]
    term = next(iter(found)) if len(found) == 1 else (terms[0] if not found and terms else '')
    return term if term and ',' not in term and len(term) >= 3 else ''


def name_term(item):
    """The term from an item's Name, for when its What names none (log_term): the Name itself when it is exactly one
    address (IPv4 or IPv6), or exactly one account's or group's name - the item's kind is 'Account' or 'Group' and
    the Name one token such a name can be. The checks take them from the lines they count (an address after 'from',
    a client of an access log; an account after 'for', 'user=', 'name=' or in acct="..."; a group after 'new group:
    name=' or in grp="..."), so every such line holds it. '' for anything else - 'root from 203.0.113.9', 'UID 1001',
    'GID 1001', a path, a program, a rule key, a record type: the log opens unfiltered."""
    name = str(item.get('name') or '')
    try:
        ipaddress.ip_address(name)
        return name
    except ValueError:
        pass
    return name if item.get('kind') in ('Account', 'Group') and len(name) >= 3 and _ACCOUNT.fullmatch(name) else ''


def sources_of(where):
    """The files an item's Read from names: 'var/log/secure, var/log/audit/audit.log' (the '…' or 'and 2 more' of a
    long list names none)."""
    return [rel.strip() for rel in _MORE.sub('', str(where or '')).split(', ') if rel.strip()]


AUDIT_NOTE = "audit times as the Log Viewer shows them: this machine's local time"


def window_of(item, rel):
    """The window of an item's link to the log `rel`: the item's own, or - for an item read from logs with different
    clocks - the one of that log ({'audit': ..., 'log': ...}: the audit log's, the others')."""
    window = item.get('at')
    if isinstance(window, dict) and 'from' not in window:
        window = window.get('audit' if '/audit/' in '/' + rel else 'log')
    return window or None


def open_logs(item, root):
    """An item's Logs cell: a link per log it was read from that the Log Viewer of this report (root) lists, each
    named by its file for a screen reader, searched for the item's term - its own, else What's, else Name's (log_term,
    name_term) - and opened at the item's time when it has one (window_of); '' when it was read from no such log."""
    if not root:
        return ''
    from parsers.sosreport import log_viewer
    term = item.get('term')
    if term is None:
        term = log_term(item['what']) or name_term(item)
    links = []
    for rel in dict.fromkeys(item.get('logs') or sources_of(item['where'])):
        name = log_viewer.listed_name(root, rel)
        if name and ',' not in name and '*' not in name:
            links.append(log_link(OPEN_LOGS, [name], term, rel, aria=f"{OPEN_LOGS}: {rel}", window=window_of(item, rel)))
    return _kinds.lines(links)


_PLAIN = re.compile(r'[^\s,"\'\\]{2,80}')


def safe_term(*words):
    """A link's term from words a check read out of the log's own fields (a program, a module, a record type) - never
    a command line or an argument: the words that are plain (no comma, quote or white space, 2 to 80 characters),
    joined as the viewer's any-of list; '' when none is."""
    return ','.join(dict.fromkeys(w for w in (str(x or '') for x in words) if _PLAIN.fullmatch(w)))


# ---------------------------------------------------------------- a check's result

def text(value, limit=300):
    value = '' if value is None else str(value)
    return value if len(value) <= limit else value[:limit - 1] + '…'


def item(name, what='', kind='', where='', link=None, logs=None, at=None, term=None):
    """One thing a check found: a name (an account, a process, an option, a file), what is wrong with it and where
    it was read - never a secret. link: _kinds.link() to the page that shows more. logs: every file it was read from,
    where `where` shortens the list ('and 1 more'). at: the window its Logs links open the log at (at(); or
    {'audit': at(), 'log': at()} for an item of logs with different clocks). term: what those links search for
    instead of What's or Name's term ('' for none) - never a secret, a command line or an argument."""
    out = {'kind': text(kind, 40), 'name': text(name, 200), 'what': text(what), 'where': text(where, 200), 'link': link, 'logs': list(logs or [])}
    if at:
        out['at'] = at
    if term is not None:
        out['term'] = text(term, 200)
    return out


def violation(cid, items, note='', severity=None, total=None):
    items = list(items)
    return {'id': cid, 'verdict': 'violation', 'items': items[:ITEMS_MAX], 'total': total if total is not None else len(items), 'note': note, 'severity': severity or CHECKS[cid]['severity']}


def passed(cid, note=''):
    return {'id': cid, 'verdict': 'pass', 'items': [], 'total': 0, 'note': note, 'severity': CHECKS[cid]['severity']}


def judged(cid, items, note='', severity=None, total=None):
    """A violation when the check found something, else a pass."""
    items = list(items)
    return violation(cid, items, note, severity, total) if items else passed(cid, note)


def missing(cid, what, looked, reason='sos ran without the plugin that collects it, or the file was left out'):
    """What the check reads is not in the sosreport: findings.no_data's three parts (what, where, why)."""
    return {'id': cid, 'verdict': 'missing', 'items': [], 'total': 0, 'note': '', 'severity': CHECKS[cid]['severity'], 'what': what, 'looked': list(looked), 'reason': reason}


def not_applicable(cid, why):
    return {'id': cid, 'verdict': 'na', 'items': [], 'total': 0, 'note': why, 'severity': CHECKS[cid]['severity']}


def looked_text(res):
    return 'looked for ' + ', '.join(res.get('looked') or []) + (f"; {res['reason']}" if res.get('reason') else '')


def reference_of(cid):
    return '; '.join(CHECKS[cid]['refs'])


def reference_short(cid):
    """The reference column's text: 'CIS 5.1.20 · T1078.003', 'STIG RHEL-09-671010', 'NIST IR 8547 4.1.2', 'CIS 1.6.3 · NIST SP 800-131A Rev. 2 3, 9', '-' for a check that cites none."""
    refs = CHECKS[cid]['refs']
    parts = []
    sections = [r[len(CIS) + 1:].split(' ', 1)[0] for r in refs if r.startswith(CIS)]
    if sections:
        parts.append('CIS ' + ', '.join(sections))
    rules = [r[len(STIG) + 1:].split(' ', 1)[0] for r in refs if r.startswith(STIG)]
    if rules:
        parts.append('STIG ' + ', '.join(rules))
    ids = [r[len(ATTACK) + 1:].split(' ', 1)[0] for r in refs if r.startswith(ATTACK)]
    if ids:
        parts.append(', '.join(ids))
    for doc in NIST_DOCS:
        sections = [r[len(doc) + 1:].split(' ', 1)[0] for r in refs if r.startswith(doc + ' ')]
        if sections:
            parts.append(doc + ' ' + ', '.join(sections))
    for prefix, short in SHORT_SOURCES:          # 'SP 800-52r2 3.1, 3.7', 'RFC 8996'
        sections = [r[len(prefix) + 1:].split(' ', 1)[0] for r in refs if r.startswith(prefix + ' ')]
        if sections:
            parts.append(short + ' ' + ', '.join(sections))
    return ' · '.join(parts) or '-'


def state_of(res):
    """(badge kind, text, why): the one verdict of the row, the detail and the Findings. The hover text (why) ends
    with what the check is based on."""
    c = CHECKS[res['id']]
    v = res['verdict']
    based = f" Based on {reference_of(res['id'])}." if CHECKS[res['id']]['refs'] else ''
    if v == 'violation':
        return BADGE[res['severity']], 'Violation', f"{res['total']} found: {c['look']} is not \"{c['secure']}\"." + based
    if v == 'pass':
        return 'ok', 'Pass', (res.get('note') or c['secure']) + '.' + based
    if v == 'missing':
        return 'muted', 'Not in this sosreport', looked_text(res) + '.' + based
    return 'muted', 'Not applicable', (res.get('note') or '') + '.' + based


COLUMNS = [('check', 'Check', 'text', 1), ('source', 'Source', 'narrow', 3), ('reference', 'Reference', 'narrow', 2), ('severity', 'Severity', 'narrow', 2), ('found', 'Found', 'num', 1, 'num')]
RESULTS = ('Violation', 'Pass', 'Not in this sosreport', 'Not applicable')


def checks_page(sub_tab, plural, area_column=False):
    cols = ([('area', 'Shown on', 'narrow', 2)] if area_column else []) + COLUMNS
    return _kinds.page(TAB, sub_tab, 'Security check', plural, cols, namespaced=False, state='Result', only='Only violations', name='ID', name_w='narrow',
                       filters=(('severity', 'Severity', [(s, s) for s in SEVERITIES]), ('result', 'Result', [(r, r) for r in RESULTS])))


def as_object(res, actions=None, root=None):
    """The check's result as an object of the shared kinds page: `_row`, `_state`, `_facets`, `_detail`. The JSON of
    the detail is this object - the catalogue's words and the names found. root: the report's, for the Logs column."""
    cid = res['id']
    c = CHECKS[cid]
    kind, label, why = state_of(res)
    obj = {'kind': 'SecurityCheck', 'metadata': {'name': cid},
           'spec': {'check': c['title'], 'source': SOURCE, 'references': c['refs'], 'severity': res['severity'], 'reads': c['look'], 'secureSetting': c['secure'], 'remediation': c['fix']},
           'status': {'result': label, 'found': res['total'], 'note': res.get('note') or '', 'lookedFor': res.get('looked') or []}}
    # the shared detail's sections a check does not have (a pod template, conditions, events, field ownership) stay empty
    obj['_detail'] = {'kind': 'SecurityCheck', 'findings': [], 'containers': [], 'volumes': [], 'conditions': [], 'events': [], 'ownership': None, 'age': '', 'owner': None, 'labels': {}, 'annotations': 0}
    _kinds.judge(obj, [(kind, label, why)] if res['verdict'] == 'violation' else [], ok=label, ok_kind=kind, why=why)
    d = obj['_detail']
    if res['verdict'] == 'missing':
        d['findings'] = [no_data(res['what'], res['looked'], res['reason'])]
    obj['_row'] = {'check': c['title'], 'source': SOURCE, 'reference': reference_short(cid), 'severity': res['severity'], 'found': res['total'] if res['verdict'] == 'violation' else '-', 'area': AREAS.get(c['area'], '')}
    obj['_sort'] = {'found': res['total'], 'severity': SEVERITIES.index(res['severity'])}
    obj['_facets'] = {'severity': [res['severity']], 'result': [label]}
    d['summary'] = [['Check', c['title']], ['Result', _kinds.badge(kind, label)], ['Severity', res['severity']], ['Source', SOURCE], ['Based on', _kinds.lines(c['refs']) if c['refs'] else ''],
                    ['Looks at', c['look']], ['Secure setting', c['secure']], ['Found', _kinds.plural_s(res['total'], 'item') if res['verdict'] == 'violation' else ''],
                    ['Looked for', ', '.join(res.get('looked') or [])], ['Why not judged', res.get('reason') if res['verdict'] == 'missing' else ''],
                    ['Note', res.get('note') or ''], ['About', c['more']], ['Remediation', c['fix']]]
    rows = [[i['kind'], i['link'] or i['name'], i['what'], i['where']] for i in res['items']]
    logs = [open_logs(i, root) for i in res['items']]
    head = [('Kind', 'narrow'), ('Name', 'text'), ('What', 'wrap'), ('Read from', 'text')]
    if any(logs):      # the column only where a row has a log to open: a check that reads configuration has none
        head, rows = head + [('Logs', 'narrow')], [row + [cell] for row, cell in zip(rows, logs)]
    d['tables'] = [_kinds.table('Found', head, rows, total=res['total'])] if rows else []
    d['actions'] = actions or []
    return obj


def names_of(res, n=4):
    seen = []
    for i in res['items']:
        if i['name'] not in seen:
            seen.append(i['name'])
    return ', '.join(seen[:n]) + (' …' if len(seen) > n else '')


def missing_inputs(results):
    """{(what, the places looked for, the reason): [the checks it leaves unjudged]}."""
    gone = {}
    for res in results:
        if res['verdict'] == 'missing':
            gone.setdefault((res['what'], tuple(res['looked']), res['reason']), []).append(res['id'])
    return gone


def id_hint(cid):
    """'L2 · Jacarium check: Successful login after ... (MITRE ATT&CK T1110 (Brute Force); ...)': an id's hover text."""
    c = CHECKS.get(cid)
    return f"{cid} \u00b7 {SOURCE} check: {c['title']}" + (f" ({'; '.join(c['refs'])})" if c['refs'] else '') if c else ''


def nothing_judged(results):
    """True when not one check found what it reads: the page then says so once, instead of a line and a row per check."""
    return bool(results) and all(res['verdict'] == 'missing' for res in results)


def nothing_finding(results):
    """The one missing-data line of a page (or of the group) none of whose checks could be judged: every place looked for."""
    looked = []
    for res in results:
        for rel in res['looked']:
            if rel not in looked:
                looked.append(rel)
    return no_data(f"Nothing the {_kinds.plural_s(len(results), 'security check')} read is in this sosreport: none judged", looked,
                   'sos ran without the plugins that collect it, or the files were left out')


def findings_of(results, sub_tab, limits=True):
    """The Findings of a page of checks: a line per violation (linked to the page searched for the check, with what
    it is based on), one no_data line per input that was looked for in vain (the checks it leaves unjudged named), a
    GOOD only for checks that ran on data, and what a sosreport cannot show."""
    if nothing_judged(results):
        return [nothing_finding(results)] + ([finding('info', *LIMITS)] if limits else [])    # what is missing first, then what a sosreport cannot show
    out, gone = [], missing_inputs(results)
    npass = 0
    for res in results:
        c = CHECKS[res['id']]
        if res['verdict'] == 'violation':
            out.append(finding(BADGE[res['severity']], f"{res['id']} {c['title']}: {res['total']} found", f"{res['severity']}, {SOURCE}" + (f" ({reference_short(res['id'])})" if c['refs'] else '') + f": {names_of(res)}",
                               tab=TAB, sub_tab=sub_tab, query=res['id'], count=res['total'], hint=id_hint(res['id'])))
        elif res['verdict'] == 'pass':
            npass += 1
    for (what, looked, reason), ids in gone.items():
        out.append(no_data(f"{what}: {', '.join(ids)} not judged", list(looked), reason))
    if npass and not any(f['severity'] in ('bad', 'warn') for f in out):
        out.append(finding('good', f"{_kinds.plural_s(npass, 'check')} passed" + (f", {sum(len(v) for v in gone.values())} not judged" if gone else '')))
    if limits:
        out.append(finding('info', *LIMITS))
    return sort_findings(out)


def page_result(results, the_page, directory, actions=None):
    """parse()'s result of a page of checks, its Findings remembered for findings()."""
    # a report that holds nothing the page reads: no list of unjudged checks, the Findings strip says it once
    out = {'_page': the_page}
    if not nothing_judged(results):
        out[''] = {res['id']: as_object(res, (actions or {}).get(res['id']), report_root(directory)) for res in results}
    remember((TAB, the_page['sub_tab'], report_root(directory)), findings_of(results, the_page['sub_tab']))
    return out


def recalled(the_page, directory, parse):
    return recall((TAB, the_page['sub_tab'], report_root(directory)), lambda: parse(directory)) or [finding('info', *LIMITS)]


def counts(results):
    """The numbers of the group page's status cards."""
    out = {'total': len(results), 'violation': 0, 'pass': 0, 'missing': 0, 'na': 0}
    out.update({s: 0 for s in SEVERITIES})
    for res in results:
        out[res['verdict']] = out.get(res['verdict'], 0) + 1
        if res['verdict'] == 'violation':
            out[res['severity']] += 1
    return out
