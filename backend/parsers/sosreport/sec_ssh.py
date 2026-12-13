"""Security > SSH & Authentication of a sosreport: how the host lets people in (checks S1-S14).

Read: the SSH daemon's effective configuration - sos_commands/ssh/sshd_-T when sos captured it (every option with
the value in force, the defaults and the crypto policy included), else etc/ssh/sshd_config with the files it
includes (etc/ssh/sshd_config.d/*.conf): the first value of an option wins, as in sshd, a Match block is not
followed, and an option that is not set takes OpenSSH's default; the system crypto policy
(etc/crypto-policies/state/current, config, update-crypto-policies --show); FIPS mode (proc/sys/crypto/fips_enabled);
the PAM stacks of etc/pam.d. S13 (post-quantum readiness) also reads the key exchanges the crypto policy wrote for sshd
(etc/crypto-policies/back-ends/opensshserver.config) and the version of the openssh-server package; S14 (SHA-1 and
DSA signatures) reads the same places for the signature algorithm lists, and the HostKey lines.

S8 judges the policy and its subpolicies ("DEFAULT:SHA1"). What a subpolicy of the crypto-policies package does was
read in its .pmod file (gitlab.com/redhat-crypto/fedora-crypto-policies: the commits CentOS Stream 9 and 10 package,
the rhel8 branch and master) and is written down in SUBPOLICIES; one of the host's own
(etc/crypto-policies/policies/modules/*.pmod, which sos copies with /etc/crypto-policies/* and which wins over a
packaged one of that name) is read, directive by directive (subpolicy_effect).

Not judged: a Match block's overrides (they depend on who connects), host keys and their strength (sos does not
collect them: a DSA host key is told by its file's name only), the password policy of login.defs and pwquality
(compliance, not a sign of compromise)."""
import fnmatch
import re

from . import _seccheck as sc

SUB = 'sec_ssh'
PAGE = sc.checks_page(SUB, 'SSH & Authentication checks')
SSHD_T = 'sos_commands/ssh/sshd_-T'
SSHD_CONFIG = 'etc/ssh/sshd_config'
LOOKED_SSHD = [SSHD_T, SSHD_CONFIG, 'etc/ssh/sshd_config.d/*.conf']
DEFAULTS = {'permitrootlogin': 'prohibit-password', 'passwordauthentication': 'yes', 'permitemptypasswords': 'no', 'x11forwarding': 'no', 'hostbasedauthentication': 'no',
            'ignorerhosts': 'yes', 'permituserenvironment': 'no', 'strictmodes': 'yes'}
# (pattern, why, severity): what is weak in each list. A name can start with a + - ^ of an OpenSSH list edit.
WEAK = {
    'ciphers': [('3des-cbc', '3DES', 'Medium'), ('arcfour*', 'RC4', 'Medium'), ('blowfish-cbc', 'Blowfish in CBC mode', 'Medium'), ('cast128-cbc', 'CAST in CBC mode', 'Medium'), ('*-cbc*', 'CBC mode', 'Low')],
    'macs': [('hmac-md5*', 'MD5', 'Medium'), ('umac-64*', 'a 64-bit tag', 'Low'), ('hmac-ripemd160*', 'RIPEMD-160', 'Low'), ('hmac-sha1-96*', 'SHA-1 cut to 96 bits', 'Medium'), ('hmac-sha1*', 'SHA-1', 'Low')],
    'kexalgorithms': [('diffie-hellman-group1-sha1', 'a 1024-bit group with SHA-1', 'Medium'), ('diffie-hellman-group14-sha1', 'SHA-1', 'Low'), ('diffie-hellman-group-exchange-sha1', 'SHA-1', 'Low')],
}
OPTION_NAMES = {'ciphers': 'Ciphers', 'macs': 'MACs', 'kexalgorithms': 'KexAlgorithms'}
PAM_AUTH_FILES = ('system-auth', 'password-auth', 'sshd', 'login', 'common-auth')
PAM_DIRS = ('/lib/security/', '/lib64/security/', '/usr/lib/security/', '/usr/lib64/security/', '/lib/x86_64-linux-gnu/security/', '/usr/lib/x86_64-linux-gnu/security/')
# S13: a hybrid post-quantum key exchange by its name (mlkem768x25519-sha256, RHEL's mlkem768nistp256-sha256 and
# mlkem1024nistp384-sha384, sntrup761x25519-sha512 with or without @openssh.com), where the crypto policy writes
# sshd's list, and since when OpenSSH has one (8.5) and offers it by default (9.0; ML-KEM from 9.9): its release notes
PQ_KEX = ('mlkem*', 'sntrup761*')
POLICY_SSHD = 'etc/crypto-policies/back-ends/opensshserver.config'
PACKAGES = ('installed-rpms', 'sos_commands/rpm/package-data', 'sos_commands/dpkg/dpkg_-l')
PQ_FIRST, PQ_DEFAULT, MLKEM_FIRST = (8, 5), (9, 0), (9, 9)
LOOKED_KEX = [SSHD_T, POLICY_SSHD, PACKAGES[0]]
RE_OPENSSH = re.compile(r'^(?:ii\s+)?openssh-server(?::\S+)?[-\s]+(?:\d+:)?(\d+)\.(\d+)')
RE_POLICY_KEX = re.compile(r'(?<!GSSAPI)KexAlgorithms[ =]([^\s\'"]+)')           # "KexAlgorithms a,b" or RHEL 8's "-oKexAlgorithms=a,b"; not GSSAPIKexAlgorithms
# S14: the signature algorithms that use SHA-1 or DSA, by their OpenSSH names (ssh-rsa is RSA with SHA-1, not the RSA
# key type; the -cert- names are the same signatures of a certificate's key; v00 certificates left with OpenSSH 7.0),
# the options that list what sshd accepts, and when OpenSSH stopped accepting them by default (its release notes:
# 7.0 turned ssh-dss off, 8.2 took ssh-rsa out of CASignatureAlgorithms, 8.8 turned ssh-rsa off, 10.0 removed DSA)
WEAK['signatures'] = [('ssh-dss', 'DSA (a 160-bit key with SHA-1)', 'Medium'), ('ssh-dss-cert-v0?@openssh.com', 'a certificate of a DSA key', 'Medium'),
                      ('ssh-rsa', 'RSA with SHA-1', 'Low'), ('ssh-rsa-cert-v0?@openssh.com', 'a certificate of a key that signs with RSA and SHA-1', 'Low')]
SIGNATURE_OPTIONS = (('hostkeyalgorithms', 'HostKeyAlgorithms'), ('pubkeyacceptedalgorithms', 'PubkeyAcceptedAlgorithms'), ('casignaturealgorithms', 'CASignatureAlgorithms'),
                     ('hostbasedacceptedalgorithms', 'HostbasedAcceptedAlgorithms'))
SIGNATURE_ALIASES = {'pubkeyacceptedalgorithms': 'pubkeyacceptedkeytypes', 'hostbasedacceptedalgorithms': 'hostbasedacceptedkeytypes'}       # the names before OpenSSH 8.5
DSA_OFF, CA_SHA1_OFF, RSA_SHA1_OFF, DSA_GONE = (7, 0), (8, 2), (8, 8), (10, 0)
LOOKED_SIGNATURES = [SSHD_T, POLICY_SSHD, PACKAGES[0]]
RE_DSA_KEY = re.compile(r'(?<!ec)dsa', re.I)             # ssh_host_dsa_key, not ssh_host_ecdsa_key
# S8: the system crypto policy and its subpolicies
POLICY_FILES = ('etc/crypto-policies/state/current', 'sos_commands/crypto/update-crypto-policies_--show', 'etc/crypto-policies/config')
MODULES_DIR = 'etc/crypto-policies/policies/modules'
# the packaged subpolicies that weaken: name: (severity, what its .pmod turns on). AD-SUPPORT is not here: what it
# does depends on the release (weakened_policy)
SUBPOLICIES = {
    'SHA1': ('Medium', 'turns SHA-1 back on, as a hash and in signatures (RSA, RSA-PSS and ECDSA with SHA-1, SHA-1 in certificates)'),
    'AD-SUPPORT-LEGACY': ('Medium', 'turns on RC4 with MD5 (arcfour-hmac-md5) and the AES types with HMAC-SHA1 for Kerberos'),
    'NO-ENFORCE-EMS': ('Low', 'TLS 1.2 without the Extended Master Secret is accepted again under FIPS: not what FIPS 140-3 requires'),
    'GOST': ('Info', 'adds the GOST algorithms, the old GOST R 34.11-94 hash among them (an upstream example, not a RHEL subpolicy): review'),
}
# the packaged subpolicies that do not: what each does, for the note
SUBPOLICIES_FINE = {'NO-SHA1': 'removes SHA-1', 'NO-HMAC-SHA1': 'removes HMAC-SHA1', 'NO-CAMELLIA': 'removes Camellia', 'ECDHE-ONLY': 'allows only the ECDHE key exchanges',
                    'OSPP': 'restricts FIPS further (Common Criteria OSPP)', 'PQ': 'adds post-quantum algorithms', 'TEST-PQ': 'adds experimental post-quantum algorithms (not for production)',
                    'NO-PQ': 'removes the post-quantum algorithms'}
# a subpolicy of the host's own: the values that weaken when a list option adds or sets them (crypto-policies' names)
PMOD_WEAK = {'hash': ('SHA1', 'MD5', 'GOSTR94'), 'sign': ('*-SHA1', 'DSA-*', '*-MD5'), 'cipher': ('RC4-*', '3DES-*', 'DES-*', 'DES40-*', 'RC2-*', 'NULL'), 'mac': ('HMAC-MD5', 'UMAC-64'),
             'group': ('FFDHE-1024', 'FFDHE-1536'), 'key_exchange': ('DHE-DSS',), 'protocol': ('TLS1.0', 'TLS1.1', 'DTLS1.0', 'DTLS0.9', 'SSL3.0', 'IKEV1')}
PMOD_SIZES = ('min_dh_size', 'min_rsa_size', 'min_dsa_size')            # bits: the policies require 2048
# (the value that weakens, the value that restricts) of the options that are a switch
PMOD_SWITCHES = {'sha1_in_certs': ('1', '0'), '__ems': ('RELAX', 'ENFORCE'), '__openssl_block_sha1_signatures': ('0', '1'), 'arbitrary_dh_groups': (None, '0'), 'ssh_certs': (None, '0')}
RE_PMOD = re.compile(r'^([A-Za-z_]\w*)(@\S+)?\s*=\s*(.*)$')
RE_OPTION = re.compile(r'^(\w+)(?:\s*=\s*|\s+)(.*)$')
RE_PAM = re.compile(r'^(-?\w+)\s+(\[[^\]]*\]|\S+)\s+(\S+)(.*)$')


def sshd_options(report):
    """({option in lower case: (value, the file it was read from)}, the files read, effective) - effective is True
    when the values come from `sshd -T`; ({}, [], False) when the report holds neither."""
    opts = {}
    if report.has(SSHD_T) and report.signature([SSHD_T])[0][1] > 0:
        for line in report.lines(SSHD_T):
            key, _, value = line.strip().partition(' ')
            if key and value and not key.endswith(':'):          # "sshd: no hostkeys available" is not an option
                opts.setdefault(key.lower(), (value.strip(), SSHD_T))
        if 'permitrootlogin' in opts or 'port' in opts:
            return opts, [SSHD_T], True
        opts = {}
    if not report.has(SSHD_CONFIG):
        return {}, [], False
    read = []

    def load(rel, depth=0):
        if rel in read or depth > 4:
            return
        read.append(rel)
        for raw in report.lines(rel):
            line = raw.strip()
            if not line or line.startswith('#'):
                continue
            m = RE_OPTION.match(line)                # "Option value" or "Option=value"
            if not m:
                continue
            key, value = m.group(1).lower(), m.group(2).strip().strip('"')
            if key == 'match':
                return                       # the global section ends at the first Match
            if key == 'include':
                for pattern in value.split():
                    pattern = pattern if pattern.startswith('/') else '/etc/ssh/' + pattern
                    for inc in report.glob(pattern.lstrip('/')):
                        load(inc, depth + 1)
                continue
            if key and value:
                opts.setdefault(key, (value, rel))
    load(SSHD_CONFIG)
    return opts, read, False


def weak_names(option, value):
    """[(name, why, severity)] of the weak algorithms in a list."""
    out = []
    for name in value.split(','):
        name = name.strip()
        if not name or name.startswith('-'):        # "-name" removes it from the default list
            continue
        bare = name.lstrip('+^')
        for pattern, why, sev in WEAK[option]:
            if fnmatch.fnmatchcase(bare, pattern):
                out.append((bare, why, sev))
                break
    return out


def crypto_policy(report):
    """(the policy's name with its subpolicies - 'DEFAULT:SHA1' -, the file it was read from) or (None, None)."""
    for rel in POLICY_FILES:
        for line in report.text(rel, 4096).splitlines():
            line = line.strip()
            if line and not line.startswith('#'):
                return line.upper(), rel
    return None, None


def el_major(report):
    """The major release of a RHEL-like host (8, 9, 10), or None."""
    m = re.search(r'release (\d+)', report.text('etc/redhat-release', 4096)) or re.search(r'^VERSION_ID="?(\d+)', report.text('etc/os-release', 4096), re.M)
    return int(m.group(1)) if m else None


def subpolicy_effect(text):
    """(what weakens, what else changes) of a subpolicy file, each a list of 'option: value': a list option that
    adds or sets a weak value, a minimum size below 2048 bits, a switch set to its weak side weaken; an omission
    ("-NAME"), a larger size and a switch set to its strict side are neither; everything else is a change that is
    not judged."""
    weak, other = [], []
    for line in re.sub(r'\\\r?\n', ' ', text).splitlines():
        m = RE_PMOD.match(line.split('#', 1)[0].strip())
        if not m:
            continue
        key, scope, value = m.group(1).lower(), m.group(2) or '', m.group(3).strip()
        name = m.group(1) + scope
        if key in PMOD_SIZES:
            if not value.isdigit() or int(value) < 2048:
                (weak if value.isdigit() else other).append(f"{name} = {value}")
        elif key in PMOD_SWITCHES:
            loose, strict = PMOD_SWITCHES[key]
            if value.upper() != strict:
                (weak if value.upper() == loose else other).append(f"{name} = {value}")
        else:
            for token in value.split():
                if token.startswith('-'):
                    continue
                bare = token.strip('+').upper()
                (weak if any(fnmatch.fnmatchcase(bare, p) for p in PMOD_WEAK.get(key, ())) else other).append(f"{name}: {token.strip('+')}")
    return weak, other


def weakened_policy(report, policy, where):
    """S8: the policy and each of its subpolicies; a subpolicy file of the host's own is read."""
    base, *modules = [p.strip() for p in policy.split(':') if p.strip()] or ['']
    local = {rel.rsplit('/', 1)[-1][:-len('.pmod')].upper(): rel for rel in report.glob(MODULES_DIR + '/*.pmod')}
    items, fine = [], []
    if base == 'LEGACY':
        items.append((sc.item(base, 'LEGACY keeps SHA-1 and other old algorithms for old peers (SHA-1 signatures on RHEL 8 and 9; on RHEL 8 also TLS 1.0 and 1.1, DSA, 3DES, RC4 and 1024-bit keys)',
                              kind='Crypto policy', where=where), 'Medium'))
    for mod in modules:
        if mod in local:                                # the host's own file wins over a packaged subpolicy of that name
            weak, other = subpolicy_effect(report.text(local[mod], 1 << 16))
            if weak:
                sev = 'Low' if all(w.lower().startswith('__ems') for w in weak) else 'Medium'
                items.append((sc.item(mod, f"a subpolicy of this host that turns on {', '.join(weak[:8])}" + (' …' if len(weak) > 8 else ''), kind='Subpolicy', where=local[mod]), sev))
            elif other:
                items.append((sc.item(mod, f"a subpolicy of this host that changes {', '.join(other[:8])}" + (' …' if len(other) > 8 else '') + ': review', kind='Subpolicy', where=local[mod]), 'Info'))
            else:
                fine.append(f"{mod} (a subpolicy of this host) only removes or restricts")
        elif mod == 'AD-SUPPORT':
            release = el_major(report)
            if release is not None and release >= 9:
                fine.append(f"{mod} turns on AES-256 with HMAC-SHA1 for Kerberos (RHEL {release})")
            elif release == 8:
                items.append((sc.item(mod, 'turns on RC4 with HMAC-MD5 for Kerberos (RHEL 8)', kind='Subpolicy', where=where), 'Medium'))
            else:
                items.append((sc.item(mod, 'turns on RC4 with HMAC-MD5 for Kerberos on RHEL 8, AES-256 with HMAC-SHA1 on RHEL 9 and later: the release is not in the report (etc/redhat-release)',
                                      kind='Subpolicy', where=where), 'Low'))
        elif mod in SUBPOLICIES:
            items.append((sc.item(mod, SUBPOLICIES[mod][1], kind='Subpolicy', where=where), SUBPOLICIES[mod][0]))
        elif mod in SUBPOLICIES_FINE:
            fine.append(f"{mod} {SUBPOLICIES_FINE[mod]}")
        else:
            items.append((sc.item(mod, f"a subpolicy of this host whose file is not in the report ({MODULES_DIR}/{mod}.pmod): review", kind='Subpolicy', where=where), 'Info'))
    idle = sorted(set(local) - set(modules))
    note = f"the policy is {policy}" + ''.join(f"; {f}" for f in fine) + (f"; not applied: the subpolicy {', '.join(idle[:6])} of {MODULES_DIR}" if idle else '')
    worst = min((sev for _i, sev in items), key=sc.SEVERITIES.index, default=None)
    return sc.judged('S8', [i for i, _sev in items], note, severity=worst)


def openssh_version(report):
    """((major, minor), the file it was read from) of the openssh-server package, or (None, None)."""
    rel = report.first(*PACKAGES)
    for line in report.lines(rel) if rel else ():
        m = RE_OPENSSH.match(line)
        if m:
            return (int(m.group(1)), int(m.group(2))), rel
    return None, None


def policy_option(report, key):
    """(an option's value in the crypto policy's file for sshd, True when the file passes it on sshd's command line -
    RHEL 8's CRYPTO_POLICY='-oName=value ...', which wins over sshd_config) or (None, False)."""
    names = '|'.join(n for n in (key, SIGNATURE_ALIASES.get(key)) if n)
    m = re.search(rf"(?<![A-Za-z])(-o)?(?:{names})[ =]([^\s'\"]+)", report.text(POLICY_SSHD, 1 << 16), re.I)
    return (m.group(2), bool(m.group(1))) if m else (None, False)


def default_signatures(key, version):
    """The SHA-1 and DSA signature algorithms this OpenSSH accepts when the option is not set."""
    if key == 'casignaturealgorithms':
        return ['ssh-rsa'] if version < CA_SHA1_OFF else []
    return (['ssh-rsa', 'ssh-rsa-cert-v01@openssh.com'] if version < RSA_SHA1_OFF else []) + (['ssh-dss', 'ssh-dss-cert-v01@openssh.com'] if version < DSA_OFF else [])


def host_key_files(report, files, effective):
    """[(a HostKey path, the file it was read from)]: every one - sshd loads them all, where an option's first value wins."""
    out = []
    for rel in [SSHD_T] if effective else files:
        for raw in report.lines(rel):
            m = RE_OPTION.match(raw.strip())
            if m and m.group(1).lower() == 'match':
                break
            if m and m.group(1).lower() == 'hostkey' and m.group(2).strip():
                out.append((m.group(2).strip().strip('"'), rel))
    return out


def weak_signatures(report, opts, files, effective, source):
    """S14: does sshd accept a signature made with SHA-1 or DSA? Each list is judged as it is in force (sshd -T, a
    line of sshd_config, the crypto policy's list), else by what this OpenSSH accepts by default; a list that cannot
    be told is named and, when nothing was found in the others, leaves the check not judged."""
    version, pkg = openssh_version(report)
    name = f"OpenSSH {version[0]}.{version[1]}" if version else 'OpenSSH'
    policy = crypto_policy(report)[0]
    trusted_ca = opts.get('trustedusercakeys', ('none',))[0].lower() != 'none'
    items, worst, unknown, judged, argued = [], None, [], [], False

    def found(names, label, where, how=''):
        nonlocal worst
        for alg, why, sev in names:
            ca = label == 'CASignatureAlgorithms' and trusted_ca
            items.append(sc.item(alg, f"{label}: {why}{how}" + ('; TrustedUserCAKeys is set: a certificate signed this way is accepted' if ca else ''), kind='Algorithm', where=where))
            worst = 'Medium' if sev == 'Medium' or ca else worst

    for key, label in SIGNATURE_OPTIONS:
        if key.startswith('hostbased') and opts.get('hostbasedauthentication', ('no',))[0].lower() != 'yes':
            continue                                  # the list is not used
        value, where = opts.get(key) or opts.get(SIGNATURE_ALIASES.get(key), (None, None))
        listed, command_line = policy_option(report, key)
        if command_line:                              # RHEL 8: the daemon gets the policy's list as an argument, which sos's plain `sshd -T` does not show
            value, where, argued = listed, POLICY_SSHD, True
        if effective and not command_line:
            if value is not None:
                found(weak_names('signatures', value), label, where)
                judged.append(label)
            elif version and version < (DSA_OFF if key != 'casignaturealgorithms' else CA_SHA1_OFF):     # an OpenSSH this old may not print the list: what it accepts is known
                found(weak_names('signatures', ','.join(default_signatures(key, version))), label, pkg, f"; {name} accepts it by default")
                judged.append(label)
            else:
                unknown.append(label)
            continue
        if listed is not None and value is None:
            value, where = listed, POLICY_SSHD
        if value is not None and value[0] not in '+-^':                # the whole list, as written
            found(weak_names('signatures', value), label, where)
            judged.append(label)
            continue
        if value is not None and value[0] in '+^':                     # what the line adds is accepted whatever the default list is
            found(weak_names('signatures', value[1:]), label, where)
        if not version or policy:                    # the default list: this OpenSSH's - or the crypto policy's, whose file is not here
            unknown.append(label)
            continue
        gone = [p.strip() for p in value[1:].split(',')] if value and value[0] == '-' else []
        left = [n for n in default_signatures(key, version) if not any(fnmatch.fnmatchcase(n, p) for p in gone) and not any(i['name'] == n and i['what'].startswith(label + ':') for i in items)]
        found(weak_names('signatures', ','.join(left)), label, pkg, f"; {label} {'is not set' if value is None else 'edits the default list'}: {name} accepts it by default")
        judged.append(label)

    if not version or version < DSA_GONE:            # OpenSSH 10.0 cannot load a DSA key
        for path, where in host_key_files(report, files, effective):
            if RE_DSA_KEY.search(path.rsplit('/', 1)[-1]):
                items.append(sc.item(path, 'HostKey: a DSA host key, by its name (sos does not collect the keys)', kind='Host key', where=where))
                worst = 'Medium'
    read = f"read from {source}" + (f", the crypto policy's list on sshd's command line ({POLICY_SSHD})" if argued else '') + (f" and the defaults of {name} ({pkg})" if pkg and not effective else '')
    if unknown:
        why = ('sshd -T does not show the list' if effective else f"the system crypto policy ({policy}) writes the list and its file is not in the report" if policy
               else 'the default list depends on the version of OpenSSH, and the openssh-server package is not in the report')
        if not items:
            return sc.missing('S14', 'No signature algorithm list of sshd in this sosreport', LOOKED_SIGNATURES, f"{', '.join(unknown)} {'is' if len(unknown) == 1 else 'are'} not set in what was read: {why}")
        read += f"; {', '.join(unknown)} not judged: {why}"
    if items:
        return sc.violation('S14', items, read, severity=worst)
    return sc.passed('S14', f"no ssh-rsa and no ssh-dss in {', '.join(judged)}, no DSA host key; {read}")


def post_quantum_names(value):
    """The post-quantum key exchanges a KexAlgorithms value names; a list that starts with "-" removes what it names."""
    names = [] if value.startswith('-') else [n.strip().lstrip('+^') for n in value.split(',')]
    return [n for n in names if any(fnmatch.fnmatchcase(n, p) for p in PQ_KEX)]


def post_quantum(report, opts, effective, source):
    """S13: does sshd offer a post-quantum key exchange? Judged from the list in force (sshd -T, a KexAlgorithms line,
    the crypto policy's list), else from what this OpenSSH offers by default; not judged where neither can be told."""
    version, pkg = openssh_version(report)
    name = f"OpenSSH {version[0]}.{version[1]}" if version else 'OpenSSH'
    kex, where = opts.get('kexalgorithms', (None, None))
    if kex is None and not effective:               # sshd_config did not include the policy's list (RHEL 8 passes it on sshd's command line)
        m = RE_POLICY_KEX.search(report.text(POLICY_SSHD, 1 << 16))
        kex, where = (m.group(1), POLICY_SSHD) if m else (None, None)
    read = 'the effective configuration (sshd -T)' if effective else where
    offered = post_quantum_names(kex) if kex is not None else []
    if offered:
        return sc.passed('S13', f"KexAlgorithms offers {', '.join(offered)}; read from {read}")
    if not version:
        can = ''
    elif version < PQ_FIRST:
        can = f"{name} has no post-quantum key exchange (the first came with OpenSSH 8.5): the host needs a newer OpenSSH, an upgrade of the operating system, before sshd can offer one"
    elif version < PQ_DEFAULT:
        can = f"{name} has sntrup761x25519-sha512@openssh.com but does not offer it by default"
    elif version < MLKEM_FIRST:
        can = f"{name} has sntrup761x25519-sha512@openssh.com"
    else:                                            # 9.9 brought ML-KEM and sntrup761's name without @openssh.com
        can = f"{name} has mlkem768x25519-sha256 and sntrup761x25519-sha512"
    if version and version < PQ_FIRST:              # nothing to configure: the package is the finding, whatever the list says
        return sc.violation('S13', [sc.item(name, can, kind='Package', where=pkg)], f"KexAlgorithms read from {read}" if kex is not None else f"KexAlgorithms is not set: the default list of {name}; read from {source}")
    if kex is not None and (effective or kex[0] not in '+-^'):          # the whole list, as written
        return sc.violation('S13', [sc.item('KexAlgorithms', 'no post-quantum key exchange in the list' + (f"; {can}" if can else ''), kind='sshd option', where=where)], f"read from {read}")
    # KexAlgorithms is not set, or edits OpenSSH's default list (+ - ^): what this version offers by default decides
    policy = crypto_policy(report)[0]
    if not version:
        return sc.missing('S13', 'No key exchange list of sshd in this sosreport', LOOKED_KEX,
                          'KexAlgorithms is not set, and neither sshd -T, the crypto policy\'s list nor the openssh-server package is in the report: what sshd offers depends on its version')
    if version < PQ_DEFAULT and not (policy and ':' in policy):      # under a subpolicy the list may add sntrup761: not judged below
        return sc.violation('S13', [sc.item(name, can, kind='Package', where=pkg)], f"KexAlgorithms is not set: the default list of {name}; read from {source}")
    if policy:                                       # a host with crypto policies: the policy writes the list, and its file is not here
        return sc.missing('S13', 'No key exchange list of sshd in this sosreport', LOOKED_KEX[:2],
                          f"KexAlgorithms is not set in sshd_config: the system crypto policy ({policy}) writes the list, and neither sshd -T nor the policy's file is in the report")
    default = ['sntrup761x25519-sha512@openssh.com'] + (['sntrup761x25519-sha512', 'mlkem768x25519-sha256'] if version >= MLKEM_FIRST else [])
    gone = [p.strip().lstrip('-') for p in kex.split(',')] if kex and kex.startswith('-') else []
    left = [n for n in default if not any(fnmatch.fnmatchcase(n, p) for p in gone)]
    if left:
        return sc.passed('S13', f"KexAlgorithms {'is not set' if kex is None else 'keeps it in the default list'}: {name} offers {left[-1]} by default; read from {source}")
    return sc.violation('S13', [sc.item('KexAlgorithms', f"removes the post-quantum key exchanges from the default list; {can}", kind='sshd option', where=where)], f"read from {source}")


def pam_rules(report):
    """[(file, type, control, module, arguments)] of the PAM stacks in the report; None without etc/pam.d."""
    files = report.glob('etc/pam.d/*')
    if not files:
        return None
    out = []
    for rel in files[:200]:
        for raw in report.lines(rel):
            line = raw.strip()
            if not line or line.startswith('#'):
                continue
            m = RE_PAM.match(line)
            if m:
                out.append((rel, m.group(1).lstrip('-'), m.group(2), m.group(3), m.group(4).split('#')[0].strip()))
    return out


def _ends_stack(control):
    """Does a rule with this control let the stack succeed at once?"""
    return control == 'sufficient' or 'success=done' in control


def evaluate(directory):
    report = sc.Report(directory)
    out = []
    opts, files, effective = sshd_options(report)
    source = 'the effective configuration (sshd -T)' if effective else ', '.join(files[:4])

    def value(key):
        v, where = opts.get(key, (None, None))
        return (v.lower(), where, True) if v is not None else (DEFAULTS.get(key), files[0] if files else '', False)

    def option(cid, key, name, bad, what):
        v, where, was_set = value(key)
        shown = f"{name} {v}" + ('' if was_set else ' (not set: the default)')
        return sc.judged(cid, [sc.item(name, what, kind='sshd option', where=where)] if v in bad else [], f"{shown}; read from {source}")

    if not opts and not files:
        out += [sc.missing(c, 'No sshd configuration in this sosreport', LOOKED_SSHD, 'sos ran without the ssh plugin, or the host runs no SSH daemon') for c in ('S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7')]
        last = [sc.missing(c, 'No sshd configuration in this sosreport', LOOKED_SSHD, 'sos ran without the ssh plugin, or the host runs no SSH daemon') for c in ('S13', 'S14')]
    else:
        last = [post_quantum(report, opts, effective, source), weak_signatures(report, opts, files, effective, source)]
        out.append(option('S1', 'permitrootlogin', 'PermitRootLogin', ('yes',), 'yes: root can log in with a password'))
        out.append(option('S2', 'permitemptypasswords', 'PermitEmptyPasswords', ('yes',), 'yes: an account without a password can log in'))
        out.append(option('S3', 'passwordauthentication', 'PasswordAuthentication', ('yes',), 'yes: a guessed password is a login'))
        out.append(option('S4', 'x11forwarding', 'X11Forwarding', ('yes',), 'yes: a client\'s X server is reachable through the session'))
        items, worst, unset = [], None, []
        for key in ('ciphers', 'macs', 'kexalgorithms'):
            v, where = opts.get(key, (None, None))
            if v is None:
                unset.append(OPTION_NAMES[key])
                continue
            for name, why, sev in weak_names(key, v):
                items.append(sc.item(name, f"{OPTION_NAMES[key]}: {why}", kind='Algorithm', where=where))
                worst = 'Medium' if sev == 'Medium' else worst
        note = f"read from {source}" + (f"; {', '.join(unset)} not set: the system crypto policy decides (S8)" if unset else '')
        out.append(sc.judged('S5', items, note, severity=worst))
        proto, where = opts.get('protocol', (None, None))
        if proto is None:
            out.append(sc.passed('S6', 'Protocol is not set: OpenSSH 7.4 and later speak protocol 2 only'))
        else:
            out.append(sc.judged('S6', [sc.item('Protocol', f"{proto}: protocol 1 is allowed", kind='sshd option', where=where)] if '1' in proto.replace(' ', '').split(',') else [], f"Protocol {proto}"))
        trust = []
        for key, name, bad, what in (('hostbasedauthentication', 'HostbasedAuthentication', 'yes', 'yes: a host on the list logs its users in without a password'), ('ignorerhosts', 'IgnoreRhosts', 'no', 'no: a user\'s .rhosts file is honoured'),
                                     ('permituserenvironment', 'PermitUserEnvironment', 'yes', 'yes: a user can set LD_PRELOAD for the session'), ('strictmodes', 'StrictModes', 'no', 'no: keys in a world-writable home are accepted')):
            v, where, _set = value(key)
            if v == bad:
                trust.append(sc.item(name, what, kind='sshd option', where=where))
        out.append(sc.judged('S7', trust, f"read from {source}"))

    policy, where = crypto_policy(report)
    if policy is None:
        out.append(sc.missing('S8', 'No crypto policy in this sosreport', list(POLICY_FILES), 'sos ran without the crypto plugin, or the host has no system-wide crypto policies (RHEL 7 and earlier)'))
    else:
        out.append(weakened_policy(report, policy, where))

    fips = report.text('proc/sys/crypto/fips_enabled', 16).strip()
    if fips not in ('0', '1'):
        out.append(sc.missing('S9', 'No FIPS state in this sosreport', ['proc/sys/crypto/fips_enabled'], 'sos ran without the crypto plugin'))
    else:
        out.append(sc.judged('S9', [sc.item('fips_enabled', '0: the kernel is not in FIPS mode', kind='Kernel', where='proc/sys/crypto/fips_enabled')] if fips == '0' else [], f"fips_enabled is {fips}"))

    rules = pam_rules(report)
    if rules is None:
        out += [sc.missing(c, 'No PAM configuration in this sosreport', ['etc/pam.d/*'], 'sos ran without the pam plugin') for c in ('S10', 'S11', 'S12')]
    else:
        base = lambda rel: rel.rsplit('/', 1)[-1]   # noqa: E731
        nullok = [sc.item(base(rel), f"{mod} with nullok on the {typ} stack: an account without a password passes", kind='PAM file', where=rel)
                  for rel, typ, _c, mod, args in rules if base(rel) in PAM_AUTH_FILES and 'pam_unix' in mod and 'nullok' in args.split() and typ in ('auth', 'password')]
        out.append(sc.judged('S10', nullok, f"{len({r[0] for r in rules})} PAM files read"))
        stacks = [r for r in rules if base(r[0]) in ('system-auth', 'password-auth', 'common-auth')]
        if not stacks:
            out.append(sc.missing('S11', 'No system-auth or password-auth stack in this sosreport', ['etc/pam.d/system-auth', 'etc/pam.d/password-auth', 'etc/pam.d/common-auth']))
        else:
            lock = [r for r in stacks if 'pam_faillock' in r[3] or 'pam_tally2' in r[3]]
            out.append(sc.judged('S11', [] if lock else [sc.item('pam_faillock', 'not in the auth stack: any number of wrong passwords is accepted without a lockout', kind='PAM module', where=stacks[0][0])],
                                 f"{lock[0][3]} in {lock[0][0]}" if lock else ''))
        odd = []
        for rel, typ, control, mod, _args in rules:
            if typ == 'auth' and mod.rsplit('/', 1)[-1] == 'pam_permit.so' and _ends_stack(control) and base(rel) not in ('other',):
                odd.append(sc.item(base(rel), f"auth {control} pam_permit.so: the login succeeds without any proof", kind='PAM file', where=rel))
            elif mod.startswith('/') and not mod.startswith(PAM_DIRS):
                odd.append(sc.item(base(rel), f"{typ} loads the module {mod}, outside the security directories", kind='PAM file', where=rel))
        out.append(sc.judged('S12', odd, f"{len(rules)} rules of {len({r[0] for r in rules})} PAM files read"))
    return out + last


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
