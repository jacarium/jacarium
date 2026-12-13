"""RPM version comparison, the way rpm itself orders two builds: the epoch first (a number, 0 when absent), then
the version, then the release, each by rpm's segment rule (rpmvercmp of rpm 4.15 and later, with '~' and '^').

    compare('1:3.5.10-1.el9_9', '3.6.0-1.el9_9')   ->  1    the epoch decides before the version is looked at
    vercmp('1.0~rc1', '1.0')                       -> -1    a tilde sorts before everything, the end included
    vercmp('1.0^git1', '1.0')                      ->  1    a caret sorts after the end, before any other segment

Report content is untrusted text: nothing here raises on an odd string."""
import re

ARCHES = ('x86_64', 'noarch', 'aarch64', 'i686', 'i586', 'i386', 'ppc64le', 'ppc64', 's390x', 's390', 'armv7hl', 'riscv64', 'src')
_EVR = re.compile(r'^(?:(\d+):)?([^-]*)(?:-(.*))?$')


def vercmp(a, b):
    """-1, 0 or 1: rpm's rpmvercmp of two version (or release) strings."""
    a, b = str(a or ''), str(b or '')
    if a == b:
        return 0
    i = j = 0
    while i < len(a) or j < len(b):
        while i < len(a) and not (a[i].isascii() and a[i].isalnum()) and a[i] not in '~^':
            i += 1
        while j < len(b) and not (b[j].isascii() and b[j].isalnum()) and b[j] not in '~^':
            j += 1
        ca, cb = a[i:i + 1], b[j:j + 1]
        if ca == '~' or cb == '~':
            if ca != '~':
                return 1
            if cb != '~':
                return -1
            i, j = i + 1, j + 1
            continue
        if ca == '^' or cb == '^':
            if not ca:
                return -1
            if not cb:
                return 1
            if ca != '^':
                return 1
            if cb != '^':
                return -1
            i, j = i + 1, j + 1
            continue
        if not (ca and cb):
            break
        numeric = ca.isdigit()
        test = str.isdigit if numeric else str.isalpha
        si = i
        while i < len(a) and a[i].isascii() and test(a[i]):
            i += 1
        sj = j
        while j < len(b) and b[j].isascii() and test(b[j]):
            j += 1
        one, two = a[si:i], b[sj:j]
        if not two:                      # a number against letters: the number is newer
            return 1 if numeric else -1
        if numeric:
            one, two = one.lstrip('0'), two.lstrip('0')
            if len(one) != len(two):
                return 1 if len(one) > len(two) else -1
        if one != two:
            return 1 if one > two else -1
    if i >= len(a) and j >= len(b):
        return 0
    return 1 if i < len(a) else -1


def split_evr(evr):
    """'1:3.5.10-1.el9_9' -> (1, '3.5.10', '1.el9_9'); the epoch is None when the string names none."""
    m = _EVR.match(str(evr or '').strip())
    if not m:
        return None, str(evr or ''), ''
    return (int(m.group(1)) if m.group(1) is not None else None), m.group(2), m.group(3) or ''


def strip_arch(version_release):
    """'2.34-100.el9_4.2.x86_64' -> ('2.34-100.el9_4.2', 'x86_64'); ('...', '') when it ends in no architecture."""
    head, dot, tail = str(version_release or '').rpartition('.')
    return (head, tail) if dot and tail in ARCHES else (str(version_release or ''), '')


def compare(a, b):
    """-1, 0 or 1 of two builds, each 'epoch:version-release' or (epoch, version, release). An absent epoch is 0,
    as rpm takes it. A side without a release is compared by epoch and version only, as rpm does."""
    ea, va, ra = a if isinstance(a, tuple) else split_evr(a)
    eb, vb, rb = b if isinstance(b, tuple) else split_evr(b)
    ea, eb = int(ea or 0), int(eb or 0)
    if ea != eb:
        return 1 if ea > eb else -1
    c = vercmp(va, vb)
    if c or not ra or not rb:
        return c
    return vercmp(ra, rb)


def show(epoch, version, release):
    """The build as text: the epoch only when it is not 0."""
    return (f'{epoch}:' if epoch else '') + version + (f'-{release}' if release else '')
