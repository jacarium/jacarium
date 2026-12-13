"""Security > Processes & Persistence of a sosreport: what runs that should not, and what would start it again
(checks P1-P17; P6, the suspicious cron job, is J1 of Security > Scheduled Jobs).

Read: the process listing (ps auxwwwm, else the forms the Processes page reads); the open-files listing for the
executables that were deleted or only ever existed in memory (lsof, as a stream: only its txt lines are looked at);
the socket listing for a shell that owns a network socket and for connections to a mining pool's port (Network >
Connections' reader, one pass); sos's map of the running programs to their packages (pids_to_packages.json, sos 4.5
and later); systemctl status --all and the units under etc/systemd/system; sos's environment and etc/ld.so.preload;
rc.local; the kernel's taint value and modinfo; rpm -Va when sos ran it; the package list's signature column;
sysctl -a.

Miners (ATT&CK T1496.001, Compute Hijacking) are looked for three ways, from the surest to the weakest:

    P2   the program's name (the miners' own program names and the names mining malware is reported under), a
         stratum pool address among its arguments (the schemes XMRig and ethminer accept), or one of XMRig's own
         options - High
    P14  an outgoing TCP connection to a public address on a port mining pools publish. ss -n shows no host name,
         and a port alone is weak (Falco pairs its port list with the pools' names and ships the rule disabled):
         Medium only when the port is one little else uses and the program is not from a package, Low for one of
         the two, nothing for a port ordinary software uses too when the program is packaged or not known
    P15  a program that is not from a package and has used 80 % of a CPU or more over its whole life - Low. sos
         collects no snapshot of the moment: no top, and pidstat without an interval averages since boot. ps's %CPU
         is CPU time divided by the time since the process started, so a miner that began late in a long-lived
         process is diluted below the threshold, and a compiler that ran for a second shows 100 %: at least five
         minutes of CPU time are asked for. Builds, databases, JVMs and batch jobs installed outside a package
         meet it too.

Whether a program is from a package: sos's map says it for the paths rpm or dpkg was asked about; without the map
(or for a pid it leaves out) a path under the package directories counts as packaged, any other absolute path, a
path in a temporary directory and one that starts with ./ do not, and a bare name (`nginx: worker process`) is not
known - never judged. No list of program names excuses anything.

A command line can hold a password or a token: a process, a job or a unit is named by its program and the reason it
matched, never by its whole command line (System > Processes shows that, to whoever opens it).

What follows a break-in through a web application (P16, P17, and more names for P2; the system activity Microsoft
Threat Intelligence describes for the ARTEX framework, 2026-11-25 - none of it new, all of it fast):

    P16  a shell, netcat, curl, wget, python3 or perl whose parent is a web server, a database server or an
         application runtime. ps aux has no parent: the parent PIDs come from another capture of sos's process
         plugin (PPID_SOURCES; sos/report/plugins/process.py runs ps alxwww, ps -elfL and two ps axo forms).
         What is left out is what can be told apart for certain (the catalogue's text says each): a worker is not
         a shell, so an nginx worker, a php-fpm pool process or a PostgreSQL backend never matches anything.
    P17  a command line that names a service which hands out a public address to record or forward requests
         (CAPTURE_SERVICES; each domain from the service's own documentation). suspicious() knows them too, so a
         job (J1), a unit (P7) and rc.local (P9) are judged by the same list.
    P2   more tools by their program names, each from its project (ATTACK_TOOLS), and the scripts that are run by
         an interpreter (`python3 secretsdump.py`: the script is looked at, ATTACK_SCRIPTS).

Not judged here: what is scheduled. The cron tables and scripts, anacron, the users' crontabs, at jobs and the
systemd timers with the services they start are listed and judged by Security > Scheduled Jobs (sec_jobs.py, checks
J1-J10), which uses this module's suspicious() for every command it reads. Not judged at all: files in home
directories, authorized_keys, SUID files and world-writable directories (sos lists no filesystem), kernel module
signatures beyond what modinfo and the taint value say."""
import json
import os
import re

from parsers.sosreport import network_connections
from parsers.sosreport.system import decode_taint

from . import _seccheck as sc
from ._common import parse_ps_file

SUB = 'sec_persistence'
PAGE = sc.checks_page(SUB, 'Processes & Persistence checks')
PS_SOURCES = (('sos_commands/process/ps_auxwwwm', 'ps_auxwwwm'), ('sos_commands/process/ps_auxwww', 'ps_auxwwwm'), ('ps', 'ps_auxwwwm'), ('sos_commands/selinux/ps_auxZww', 'ps_auxZww'))
LSOF_SOURCES = ('sos_commands/process/lsof_M_-n_-l_-c', 'sos_commands/process/lsof_-b_M_-n_-l_-c', 'sos_commands/process/lsof_-b_M_-n_-l', 'lsof')
RPM_VA = ('sos_commands/rpm/rpm_-Va', 'rpm-Va', 'sos_commands/rpm/rpm_-V_-a')
TMP_DIRS = ('/tmp/', '/var/tmp/', '/dev/shm/', '/run/shm/')
INTERPRETERS = ('sh', 'bash', 'dash', 'zsh', 'ksh', 'python', 'python2', 'python3', 'perl', 'ruby', 'php', 'node', 'lua')
SHELLS = ('sh', 'bash', 'dash', 'zsh', 'ksh', 'csh', 'tcsh', 'fish')
NETCATS = ('nc', 'ncat', 'netcat', 'socat')
# A miner by its program name. The miners' own programs (each is its project's released binary: xmrig/xmrig,
# fireice-uk/xmr-stak, pooler's cpuminer - `minerd` - and JayDDee/cpuminer-opt, ccminer, ethminer, cgminer, bfgminer,
# NebuTech/NBMiner, trexminer/T-Rex, Lolliedieb/lolMiner, nanopool/nanominer, todxx/teamredminer,
# doktor83/SRBMiner-Multi) and the names mining malware runs under in public reports: kdevtmpfsi and kinsing (ATT&CK
# S0599), kthreaddi, sysrv, watchbog, ddgs, kerberods and khugepageds (Trend Micro, Trojan.Linux.KERBERDS), kswapd0
# (the Outlaw botnet's XMRig; the kernel's own thread reads [kswapd0], in brackets). GMiner is not here: its program
# is called `miner`. A name is compared in lower case.
MINERS = ('xmrig', 'xmr-stak', 'xmr-stak-rx', 'minerd', 'cpuminer', 'cpuminer-opt', 'ccminer', 'ethminer', 'cgminer', 'bfgminer', 'nbminer', 't-rex', 'lolminer', 'nanominer', 'teamredminer',
          'kdevtmpfsi', 'kinsing', 'kthreaddi', 'sysrv', 'watchbog', 'ddgs', 'kerberods', 'khugepageds', 'kswapd0')
MINER_PARTS = ('xmrig', 'kdevtmpfsi', 'kinsing', 'srbminer')       # part of a name: xmrig-cuda, xmrig-notls, SRBMiner-MULTI
# a pool address: stratum+tcp:// and stratum+ssl:// (XMRig), stratum[1-3]+tcp / +tls / +tls12 / +ssl, stratums:// and
# stratumss:// (ethminer), stratum+udp:// (Sigma's "Linux Crypto Mining Indicators")
RE_STRATUM = re.compile(r'\bstratum(?:[123]?\+(?:tcp|udp|ssl|tls(?:12)?)|ss?)://')
MINER_OPTIONS = ('--donate-level', '--nicehash', '--algo=rx/')    # XMRig's own options (the same Sigma rule)
PKG_MAP = 'sos_commands/process/pids_to_packages.json'
CPU_HIGH = 80.0             # P15: % of one CPU, ps's average over the life of the process
CPU_TIME_MIN = 300          # P15: seconds of CPU time - less is a burst, not a load
POOL_SOCKETS_MAX = 2000     # P14: the sockets on a pool port kept from the one pass over the listing
ATTACK_TOOLS = ('masscan', 'zmap', 'hydra', 'medusa', 'sqlmap', 'msfconsole', 'meterpreter', 'mimipenguin', 'linpeas', 'chisel', 'ligolo')
# More of them, each by the name its project builds or installs (read in the project's repository): ProjectDiscovery's
# nuclei, subfinder, katana and naabu (.goreleaser.yml: binary), ffuf (.goreleaser.yml), OJ/gobuster, epi052/feroxbuster
# (Cargo.toml), dirsearch and wfuzz (setup.py: console_scripts), sullo/nikto (nikto.pl; `nikto` as packaged),
# hashcat (src/Makefile: HASHCAT_FRONTEND), openwall/john (../run/john), nmap/ncrack (Makefile.in: TARGET), CrackMapExec
# (pyproject: cme, crackmapexec) and its successor NetExec (pyproject: nxc, netexec), lgandx/Responder (Responder.py;
# `responder` as packaged), ropnop/kerbrute (its releases are kerbrute_linux_amd64 and the like: a part of the name) and
# ARTEX itself (the forks that kept the source build ./cmd/artex into `artex`). ncrack, nuclei, nikto, gobuster, ffuf,
# john and hashcat are the tools Microsoft lists as added to ARTEX agents.
# Not here: httpx. ProjectDiscovery's prober and the command of the Python library of the same name (encode/httpx:
# [project.scripts] httpx) are both `httpx`; attack_tool() tells them apart.
ATTACK_TOOLS += ('nuclei', 'subfinder', 'katana', 'naabu', 'ffuf', 'gobuster', 'feroxbuster', 'dirsearch', 'wfuzz', 'nikto', 'hashcat', 'john', 'ncrack',
                 'cme', 'crackmapexec', 'nxc', 'netexec', 'responder', 'artex')
ATTACK_TOOL_PARTS = ('kerbrute',)
# scripts an interpreter runs (ps shows `python3 /path/secretsdump.py ...`): nikto.pl, dirsearch.py, Responder.py and
# the scripts of fortra/impacket's examples directory that dump credentials, run commands on other hosts or relay
# logins (setup.py installs every examples/*.py as a script). Compared in lower case.
ATTACK_SCRIPTS = ('nikto.pl', 'dirsearch.py', 'responder.py', 'secretsdump.py', 'psexec.py', 'wmiexec.py', 'smbexec.py', 'atexec.py', 'dcomexec.py', 'getuserspns.py', 'getnpusers.py', 'ntlmrelayx.py')
# ProjectDiscovery's httpx by options only it has (runner/options.go; Go's flag style, one dash before a long name).
# The Python command is a script: ps shows it as `python3 /usr/bin/httpx`, whose first word is the interpreter.
RE_PD_HTTPX = re.compile(r'\s-(?:list|silent|status-code|sc|title|tech-detect|td|probe|match-code|mc|threads|ports)(?:\s|$)')
UNIT_DIRS = ('/usr/lib/systemd/', '/lib/systemd/', '/etc/systemd/', '/run/systemd/', '/usr/local/lib/systemd/', '/etc/rc.d/init.d/', '/etc/init.d/', '/usr/lib/systemd/user/')
PACKAGE_DIRS = ('/usr/', '/opt/', '/lib/', '/lib64/', '/bin/', '/sbin/', '/var/lib/containers/', '/var/lib/docker/', '/var/lib/flatpak/', '/snap/')
PROGRAM_DIRS = ('/bin/', '/sbin/', '/usr/bin/', '/usr/sbin/', '/usr/lib/', '/usr/lib64/', '/usr/libexec/', '/lib/', '/lib64/')
RC_STOCK = ('touch /var/lock/subsys/local', 'exit 0')
TAINT_MODULE_BITS = {0: 'Medium', 1: 'High', 3: 'High', 12: 'Medium', 13: 'Medium'}
ACTIONS = {cid: [{'label': 'Open processes', 'tab': 'system', 'sub_tab': 'processes', 'query': '', 'title': 'System > Processes'}] for cid in ('P1', 'P2', 'P3', 'P5', 'P14', 'P15', 'P16', 'P17')}
ACTIONS['P14'] = [{'label': 'Open connections', 'tab': 'network', 'sub_tab': 'network_connections', 'query': 'filters=state=ESTABLISHED', 'title': 'Network > Connections, the established sockets'}] + ACTIONS['P14']
ACTIONS['P4'] = [{'label': 'Open open files', 'tab': 'system', 'sub_tab': 'open_files', 'query': 'deleted', 'title': 'System > Open Files, searched for deleted'}]
ACTIONS['P7'] = [{'label': 'Open services', 'tab': 'system', 'sub_tab': 'services', 'query': '', 'title': 'System > Services'}]

# what makes a command suspicious wherever it is written (a process, a job, a unit, rc.local): (pattern, why)
SUSPICIOUS = [
    (re.compile(r'\b(curl|wget|fetch)\b[^|;&]*\|\s*(sudo\s+)?(ba|da|z|k)?sh\b'), 'downloads a script and pipes it to a shell'),
    (re.compile(r'/dev/(tcp|udp)/'), 'opens a network connection through /dev/tcp'),
    (re.compile(r'\b(nc|ncat|netcat)\b.*\s(-e|-c|--exec|--sh-exec)\s'), 'netcat started with a program on the connection'),
    (re.compile(r'\bsocat\b.*\bexec:', re.I), 'socat wired to a program'),
    (re.compile(r'\bbase64\s+(-d|--decode)\b.*\|\s*(ba|da|z|k)?sh\b'), 'decodes base64 and runs the result'),
    (re.compile(r'\bpython[0-9.]*\s+-c\s.*\bsocket\b.*\b(subprocess|pty|os\.dup2)\b'), 'a Python one-liner that wires a socket to a shell'),
    (RE_STRATUM, 'connects to a mining pool (stratum)'),
    (re.compile(r'\bbash\s+-i\b.*[<>]&'), 'an interactive shell with redirected input and output'),
]
# what makes a command that is started later suspicious (a job, a unit, rc.local) - beside the patterns above, which
# the process listing is judged by too
SUSPICIOUS_LATER = [
    (re.compile(r'\b(curl|wget|fetch)\b[^|;&]*\|\s*(sudo\s+)?(python[0-9.]*|perl|ruby|php)\b'), 'downloads a script and pipes it to an interpreter'),
    (re.compile(r'\b(curl|wget)\b.*(&&|;)\s*(chmod\s+\+?[0-7x]+\s|(ba|da|z|k)?sh\s+/)'), 'downloads a file and runs it'),
    (re.compile(r'\b(xxd\s+-r|openssl\s+(enc|base64)\s[^|]*-d|base32\s+(-d|--decode)|uudecode)\b.*\|\s*(ba|da|z|k)?sh\b'), 'decodes data and runs the result'),
    (re.compile(r'\beval\s+["\']?\$\(.*\bbase64\s+(-d|--decode)\b'), 'decodes base64 and evaluates the result'),
    (re.compile(r'\b(python[0-9.]*|perl)\s+-[ce]\s.*\b(b64decode|decode_base64)\b'), 'a one-liner that decodes and runs code'),
]
HOME_DIRS = ('/home/', '/root/')


def _host(names):
    """A pattern for these domains as a host name: the domain itself or a name under it, not a part of another word
    (webhook.site, x.webhook.site - not webhook.sitemap.example or notwebhook.site)."""
    return re.compile(r'(?:^|[^\w.-])(?:[\w-]+\.)*(?:' + names + r')(?![\w-])(?!\.[a-z0-9])', re.I)


# Services that hand anyone a public address which records every request, or forwards it to a local port: (pattern,
# why). Each domain is the one the service documents: webhook.site (docs.webhook.site), Pipedream's RequestBin
# (*.m.pipedream.net, pipedream.com/docs), requestcatcher.com, Interactsh's public servers (the README of
# projectdiscovery/interactsh: oast.pro, oast.live, oast.site, oast.online, oast.fun, oast.me), Burp Collaborator
# (*.burpcollaborator.net and *.oastify.com, PortSwigger's documentation), ngrok (ngrok.com/docs: ngrok.io, ngrok.app,
# ngrok.pizza, ngrok-free.app, ngrok-free.dev), Cloudflare's quick tunnels (developers.cloudflare.com: `cloudflared
# tunnel --url` gives a trycloudflare.com address), serveo.net and localhost.run (both: ssh -R to that host).
# Microsoft reports ARTEX agents using curl with rotating webhook.site addresses to deliver scripts and return output.
CAPTURE_SERVICES = [
    (_host(r'webhook\.site'), 'contacts webhook.site, a service that records requests'),
    (_host(r'm\.pipedream\.net'), 'contacts a RequestBin (pipedream.net), a service that records requests'),
    (_host(r'requestcatcher\.com'), 'contacts requestcatcher.com, a service that records requests'),
    (_host(r'oast\.(?:pro|live|site|online|fun|me)'), 'contacts an Interactsh server (oast.*), which records the requests a tested host sends out'),
    (_host(r'burpcollaborator\.net|oastify\.com'), 'contacts Burp Collaborator, which records the requests a tested host sends out'),
    (_host(r'ngrok\.(?:io|app|pizza)|ngrok-free\.(?:app|dev)'), 'contacts an ngrok tunnel'),
    (re.compile(r'(?:^|[\s/;|&(])ngrok(?:\s|$)'), 'runs ngrok, which opens a tunnel from the internet to this host'),
    (_host(r'trycloudflare\.com'), 'contacts a Cloudflare quick tunnel (trycloudflare.com)'),
    (re.compile(r'(?:^|[\s/;|&(])cloudflared\s(?:.*\s)?tunnel\s(?:.*\s)?--url(?:[\s=]|$)'), 'opens a Cloudflare quick tunnel from the internet to this host (cloudflared tunnel --url)'),
    (_host(r'serveo\.net'), 'contacts serveo.net, which opens a tunnel from the internet to this host'),
    (_host(r'localhost\.run'), 'contacts localhost.run, which opens a tunnel from the internet to this host'),
]


def capture_service(command):
    """Why a command contacts a request-capture or tunnelling service ('' when it names none)."""
    for pattern, why in CAPTURE_SERVICES:
        if pattern.search(command or ''):
            return why
    return ''
RE_LSOF_TXT = re.compile(r'^(\S+)\s+(\d+)\s.*?\stxt\s+\S+\s+\S+\s+\S+\s+\S+\s+(\S.*)$')
RE_UNIT = re.compile(r'^[●○×*◌]?\s*(\S+\.(?:service|socket|timer|path|mount|target))(?:\s+-\s.*)?$')
RE_LOADED = re.compile(r'^\s*Loaded: \S+ \(([^;)]+)')
RE_EXEC = re.compile(r'^\s*Exec(?:Start|StartPre|StartPost|Stop|Reload)\s*=\s*[-@:+!]*(.*)$')
RE_RPM_V = re.compile(r'^([S.?][M.?][5.?][D.?][L.?][U.?][G.?][T.?][P.?]?)\s+(?:([cdglr])\s+)?(/.*)$')


def program_of(command):
    """The program a command line starts, without its arguments: 'python3 /tmp/x.py --token ...' -> 'python3
    /tmp/x.py' for an interpreter with a script, else the first word."""
    words = (command or '').split()
    if not words:
        return ''
    first = words[0]
    if os.path.basename(first).rstrip('0123456789.') in INTERPRETERS:
        for w in words[1:4]:
            if w.startswith('/'):
                return f"{first} {w}"
            if not w.startswith('-'):
                break
    return first


def temp_target(command):
    """The program or script of a command when it lives in a temporary directory, else ''."""
    for part in program_of(command).split():
        if part.startswith(TMP_DIRS):
            return part
    return ''


def hidden_target(command):
    """The program or script of a command when a directory of its path is hidden (/opt/.x/run), else ''. A home
    directory is left out: ~/.local/bin and the like are where a user's own tools live."""
    for part in program_of(command).split():
        part = part.strip('"\'')
        if part.startswith('/') and '/.' in os.path.dirname(part) and not part.startswith(HOME_DIRS):
            return part
    return ''


def suspicious(command):
    """Why a command is suspicious ('' when it is not): the patterns above, a request-capture or tunnelling service,
    or a start from a temporary or a hidden directory."""
    for pattern, why in SUSPICIOUS + SUSPICIOUS_LATER:
        if pattern.search(command):
            return why
    why = capture_service(command)
    if why:
        return why
    target = temp_target(command)
    if target:
        return f"runs {target} from a temporary directory"
    target = hidden_target(command)
    return f"runs {target} from a hidden directory" if target else ''


def attack_tool(command):
    """The scanning or attack tool a command line runs ('' when none): the program's name, or the script an
    interpreter was given (`python3 /opt/impacket/examples/secretsdump.py`, `perl nikto.pl`, `python3 /usr/bin/nxc`)."""
    words = (command or '').split()
    if not words:
        return ''
    name = os.path.basename(words[0]).lower()
    if name in ATTACK_TOOLS or any(part in name for part in ATTACK_TOOL_PARTS):
        return name
    if name == 'httpx':
        return name if RE_PD_HTTPX.search(command) else ''
    if name.rstrip('0123456789.') in INTERPRETERS:
        for w in words[1:6]:
            if w.startswith('-'):
                continue
            script = os.path.basename(w).lower()
            return script if script in ATTACK_SCRIPTS or script in ATTACK_TOOLS or any(part in script for part in ATTACK_TOOL_PARTS) else ''
    return ''


def processes(report):
    """([process rows of ps], the capture read) or (None, None)."""
    for rel, variant in PS_SOURCES:
        if report.has(rel):
            procs = parse_ps_file(report.path(rel), variant=variant).get('processes') or []
            if procs:
                return procs, rel
    return None, None


def _who(p):
    return f"pid {p.get('PID')}, user {p.get('USER')}"


def _number(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def cpu_seconds(p):
    """The CPU time of a process in seconds, from ps's TIME ([[dd-]hh:]mm:ss); `ps m` leaves the process line's to
    its threads, which are added up. None when the listing shows no time."""
    def one(value):
        days, _, rest = (value or '').rpartition('-')
        parts = rest.split(':')
        if not (2 <= len(parts) <= 3) or not all(x.isdigit() for x in parts) or (days and not days.isdigit()):
            return None
        secs = 0
        for x in parts:
            secs = secs * 60 + int(x)
        return secs + int(days or 0) * 86400
    # a process line without a time of its own is given its first thread's by the ps reader: the larger of the
    # line's and the threads' sum is the process's either way
    of_threads = [t for t in (one(t.get('TIME')) for t in p.get('threads') or []) if t is not None]
    known = [v for v in (one(p.get('TIME')), sum(of_threads) if of_threads else None) if v is not None]
    return max(known) if known else None


def package_map(report):
    """sos's map of the running programs to their packages: {pid: (path, package name, or None when no package owns
    the path)}. A pid whose path rpm or dpkg could not be asked about is left out; {} without the capture."""
    if not report.has(PKG_MAP):
        return {}
    try:
        data = json.loads(report.text(PKG_MAP, 8 << 20))
    except ValueError:
        return {}
    out = {}
    for pid, entry in (data.items() if isinstance(data, dict) else ()):
        pkg = entry.get('package') if isinstance(entry, dict) else None
        answer = pkg[0] if isinstance(pkg, list) and pkg and isinstance(pkg[0], str) else ''
        path = entry.get('path') if isinstance(entry, dict) else None
        if not answer or not isinstance(path, str) or not path.startswith('/'):
            continue    # 'unknown': the package manager was not asked, or did not answer
        out[str(pid)] = (path, None if ('is not owned by any package' in answer or 'no path found' in answer) else answer.split(':')[0])
    return out


def origin(p, pkgs):
    """Where a process's program comes from: ('package', its package or ''), ('none', why it is not from one),
    ('kernel', '') for a kernel thread, ('', '') when the listing does not say (a bare name). No program name
    decides anything: sos's map (pkgs) or the path does."""
    cmd = p.get('COMMAND') or ''
    words = cmd.split()
    if not words:
        return '', ''
    first = words[0]
    target = temp_target(cmd)
    if target:
        return 'none', f"{target} is in a temporary directory"
    if first.startswith('[') and cmd.rstrip().endswith(']'):
        return ('none', 'it looks like a kernel thread but has memory of its own') if _number(p.get('VSZ')) > 0 or _number(p.get('RSS')) > 0 else ('kernel', '')
    known = pkgs.get(str(p.get('PID')))
    if known and known[0] == first:
        return ('package', known[1]) if known[1] else ('none', f"no package owns {first}")
    if first.startswith('/'):
        return ('package', '') if first.startswith(PACKAGE_DIRS) else ('none', f"{first} is outside the package directories")
    if first.startswith(('./', '../')):
        return 'none', f"it was started by a relative path ({first})"
    return '', ''


def high_cpu(procs, rel, pkgs):
    """P15's result: the programs that are not from a package and used CPU_HIGH % of a CPU or more over their life."""
    if not any(str(p.get('%CPU') or '').replace('.', '', 1).isdigit() for p in procs):
        return sc.missing('P15', 'No CPU usage in the process listing of this sosreport', [rel], 'the capture has no %CPU column')
    items, packaged, unknown, brief = [], 0, 0, 0
    for p in procs:
        pct = _number(p.get('%CPU'))
        if pct < CPU_HIGH:
            continue
        secs = cpu_seconds(p)
        kind, why = origin(p, pkgs)
        if kind == 'kernel':
            continue
        if secs is not None and secs < CPU_TIME_MIN:
            brief += 1
        elif kind == 'package':
            packaged += 1
        elif kind != 'none':
            unknown += 1
        elif len(items) < sc.ITEMS_MAX:
            program = program_of(p.get('COMMAND') or '')
            used = f", {secs // 3600} h {secs % 3600 // 60} min of CPU time" if secs is not None else ''
            items.append(sc.item(program, f"{pct:g} % of a CPU on average since it started{used}; {why} ({_who(p)})", kind='Process', where=rel,
                                 link=sc._kinds.link(program, 'processes', tab='system', query=os.path.basename(program.split()[-1]), title='System > Processes, searched for this program')))
    rest = [f"{n} {what}" for n, what in ((packaged, 'from a package'), (unknown, 'shown without a path (where it comes from is not known)'),
                                          (brief, f"with less than {CPU_TIME_MIN // 60} minutes of CPU time")) if n]
    return sc.judged('P15', items, f"{len(procs)} processes of {rel}; %CPU is ps's average over the life of a process, not the load when sos ran" + ('; at that load and not listed: ' + ', '.join(rest) if rest else ''))


def process_checks(report, out):
    procs, rel = processes(report)
    if procs is None:
        looked = [s[0] for s in PS_SOURCES]
        out += [sc.missing(c, 'No process listing in this sosreport', looked, 'sos ran without the process plugin') for c in ('P1', 'P2', 'P5')]
        return None, looked, None
    note = f"{len(procs)} processes of {rel}"
    tmp, tools, shells, fake = [], [], [], []
    for p in procs:
        cmd = p.get('COMMAND') or ''
        words = cmd.split()
        if not words:
            continue
        name = os.path.basename(words[0]).lower()
        target = temp_target(cmd)
        if target:
            tmp.append(sc.item(target, f"running ({_who(p)})", kind='Process', where=rel))
        if name in MINERS or any(m in name for m in MINER_PARTS) or RE_STRATUM.search(cmd) or any(o in cmd for o in MINER_OPTIONS):
            tools.append(sc.item(name, f"a cryptocurrency miner by its name, its pool argument or a miner's option ({_who(p)}, {p.get('%CPU')}% CPU)", kind='Process', where=rel))
        elif attack_tool(cmd):
            tools.append(sc.item(attack_tool(cmd), f"a scanning or attack tool by its name ({_who(p)})", kind='Process', where=rel))
        for pattern, why in SUSPICIOUS:
            if pattern.search(cmd) and 'stratum' not in why:
                shells.append(sc.item(name, f"{why} ({_who(p)})", kind='Process', where=rel))
                break
        if words[0].startswith('[') and cmd.rstrip().endswith(']') and (_number(p.get('VSZ')) > 0 or _number(p.get('RSS')) > 0):
            fake.append(sc.item(cmd.strip()[:60], f"looks like a kernel thread but has {p.get('VSZ')} KiB of address space ({_who(p)})", kind='Process', where=rel))
    out.append(sc.judged('P1', tmp, note))
    out.append(sc.judged('P2', tools, note))
    out.append(sc.judged('P5', fake, note))
    return shells, [rel], procs


# ---------------------------------------------------------------- P16: under a web server or a database (and P17)

# the captures of sos's process plugin that carry the parent PID, the one with the whole command line first
PPID_SOURCES = ('sos_commands/process/ps_alxwww', 'sos_commands/process/ps_-elfL', 'sos_commands/process/ps_axo_pid_ppid_user_group_lwp_nlwp_start_time_comm_cgroup')
PPID_GLOB = 'sos_commands/process/ps_axo_flags_state_uid_pid_ppid_*'     # ... sid_cls_pri_psr_addr_sz_wchan_20_lstart_tty_time_cmd: the name changed with sos's versions
PPID_ROWS_MAX = 500000
# the parents: Microsoft's query (httpd, apache2, nginx, lighttpd, java, node, anything that begins with php) and the
# database servers of its file-write query (mysqld, mariadbd, postgres); what they start that is listed: the same
# query's sh, bash, dash, zsh, curl, wget, nc, ncat, python3 and perl
WEB_SERVERS = ('httpd', 'httpd.worker', 'httpd.event', 'apache2', 'nginx', 'lighttpd')
DB_SERVERS = ('mysqld', 'mariadbd', 'postgres')
RUNTIMES = ('java', 'node')
UNDER_SHELLS = ('sh', 'bash', 'dash', 'zsh')
UNDER_TOOLS = ('curl', 'wget', 'nc', 'ncat')
RE_UNDER_SCRIPT = re.compile(r'^(?:perl|python3(?:\.\d+)?)$')
WRAPPERS = ('sudo', 'su', 'env', 'timeout', 'nohup', 'setsid', 'xargs')     # what a shell is started through
CHAIN_MAX = 6
SERVER_WORDS = {'web': 'a web server', 'db': 'a database server', 'runtime': 'an application runtime'}


def program_name(command):
    """The name a process runs under, in lower case: the first word's file name without a login shell's dash or the
    colon of a process title ('nginx: worker process' -> nginx, '-bash' -> bash); '' for a kernel thread."""
    words = (command or '').split()
    if not words or words[0].startswith('['):
        return ''
    return os.path.basename(words[0]).lstrip('-').rstrip(':').lower()


def server_class(name):
    """'web', 'db' or 'runtime' for the name of a process that P16 looks under, else ''."""
    if name in WEB_SERVERS or name.startswith(('php-fpm', 'php-cgi')):
        return 'web'
    if name in DB_SERVERS:
        return 'db'
    return 'runtime' if name in RUNTIMES or re.match(r'^php[\d.]*$', name) else ''


def under_kind(name):
    return 'shell' if name in UNDER_SHELLS else 'tool' if name in UNDER_TOOLS else 'script' if RE_UNDER_SCRIPT.match(name) else ''


def _parents_of(report, rel):
    """{pid: (ppid, the command or the name the capture shows, its uid or user)} of one ps capture with a PPID column;
    {} when it has none. ps -elfL repeats a process for each thread: the first line counts."""
    table, cols, pi, ppi, ci, ui, whole = {}, None, 0, 0, None, None, False
    for n, line in enumerate(report.lines(rel)):
        if n > PPID_ROWS_MAX:
            break
        parts = line.split()
        if not parts:
            continue
        if cols is None:
            if 'PID' in parts and 'PPID' in parts:
                cols, header = parts, True
            elif rel.endswith('ps_axo_pid_ppid_user_group_lwp_nlwp_start_time_comm_cgroup') and len(parts) >= 8 and parts[0].isdigit() and parts[1].isdigit():
                cols, header = ['PID', 'PPID', 'USER', 'GROUP', 'LWP', 'NLWP', 'START', 'COMMAND', 'CGROUP'], False     # a capture without its header line: the columns are the file's name
            else:
                return {}
            pi, ppi = cols.index('PID'), cols.index('PPID')
            ci = next((cols.index(c) for c in ('COMMAND', 'CMD') if c in cols), None)
            ui = next((cols.index(c) for c in ('USER', 'UID') if c in cols), None)
            # the command is whole when it is the last column and no column before it holds spaces (lstart's date does)
            whole = ci == len(cols) - 1 and 'STARTED' not in cols
            if ci is not None and not whole and 'STARTED' in cols:
                ci = None
            if header:
                continue
        if whole:
            parts = line.split(None, len(cols) - 1)
        if len(parts) <= max(pi, ppi) or not parts[pi].isdigit() or not parts[ppi].isdigit():
            continue
        table.setdefault(parts[pi], (parts[ppi], parts[ci] if ci is not None and len(parts) > ci else '', parts[ui] if ui is not None and len(parts) > ui else ''))
    return table


def parent_table(report):
    """({pid: (ppid, command, uid or user)}, the capture read) from the first capture that has parent PIDs, else
    (None, None)."""
    for rel in list(PPID_SOURCES) + report.glob(PPID_GLOB):
        if report.has(rel):
            table = _parents_of(report, rel)
            if table:
                return table, rel
    return None, None


def under_servers(report, procs):
    """P16's result. procs: the rows of ps aux (None without one): their command lines and user names are used where
    the capture with the parents shows only a name."""
    table, rel = parent_table(report)
    if table is None:
        return sc.missing('P16', 'No process listing with parent PIDs in this sosreport', list(PPID_SOURCES) + [PPID_GLOB],
                          'ps aux shows no parent: sos ran without the process plugin, or with an sos that does not run these forms of ps')
    aux = {str(p.get('PID')): p for p in procs or []}

    def command(pid):
        return (aux[pid].get('COMMAND') if pid in aux else '') or table[pid][1]

    items, high, left = [], False, {'piped': 0, 'archiver': 0, 'sst': 0}
    for pid, (ppid, _cmd, who) in table.items():
        cmd = command(pid)
        name = program_name(cmd)
        kind = under_kind(name)
        if not kind:
            continue
        via, cur, seen, server = [], ppid, {pid}, None
        for _hop in range(CHAIN_MAX):
            if cur in seen or cur not in table:
                break
            seen.add(cur)
            pname = program_name(command(cur))
            cls = server_class(pname)
            if cls:
                server = (cur, pname, cls)
                break
            if under_kind(pname) not in ('shell', 'script') and pname not in WRAPPERS:
                break
            via.append(pname)
            cur = table[cur][0]
        if not server:
            continue
        spid, sname, cls = server
        if not via and kind == 'shell':
            grand = program_name(command(table[spid][0])) if table[spid][0] in table else ''
            if sname in WEB_SERVERS and sname != 'nginx' and sname != 'lighttpd' and server_class(grand) != 'web':
                left['piped'] += 1          # the parent httpd itself: a piped log ("|$"), not a request
                continue
            if sname == 'postgres' and 'archiver' in command(spid):
                left['archiver'] += 1       # archive_command
                continue
        if cls == 'db' and sname != 'postgres' and 'wsrep_sst_' in cmd:
            left['sst'] += 1                # a Galera state transfer script
            continue
        grave = cls in ('web', 'db') and kind in ('shell', 'tool')
        high = high or grave
        if len(items) < sc.ITEMS_MAX:
            user = aux[pid].get('USER') if pid in aux else (f"uid {who}" if who.isdigit() else who)
            why = '' if grave else ('; Medium: CGI scripts and hooks run this way' if cls != 'runtime' else '; Medium: build servers, schedulers and frameworks start shells of their own')
            items.append(sc.item(name, f"runs under {sname} (pid {spid}), {SERVER_WORDS[cls]}" + (f", through {' > '.join(reversed(via))}" if via else '') + f" (pid {pid}, user {user or 'not shown'}){why}", kind='Process', where=rel,
                                 link=sc._kinds.link(name, 'processes', tab='system', query=name, title='System > Processes, searched for this program')))
    rest = [f"{n} {what}" for n, what in ((left['piped'], 'a shell of the parent httpd process (a piped log)'), (left['archiver'], "a shell of PostgreSQL's archiver (archive_command)"),
                                          (left['sst'], 'a Galera state transfer script')) if n]
    return sc.judged('P16', items, f"{len(table)} processes with their parents in {rel}" + ('' if procs is not None else '; no ps aux beside it, so some are known by their name only')
                     + ('; not listed: ' + ', '.join(rest) if rest else ''), severity=None if high else 'Medium')


def capture_contacts(procs, rel):
    """P17's result from the rows of ps: the processes whose command line names a request-capture or tunnelling service."""
    items = []
    for p in procs:
        cmd = p.get('COMMAND') or ''
        why = capture_service(cmd)
        if why and len(items) < sc.ITEMS_MAX:
            name = program_name(cmd) or 'a process'
            items.append(sc.item(name, f"{why} ({_who(p)})", kind='Process', where=rel,
                                 link=sc._kinds.link(name, 'processes', tab='system', query=name, title='System > Processes, searched for this program')))
    return sc.judged('P17', items, f"{len(procs)} processes of {rel}; the service is named, the address is not")


def socket_scan(report):
    """One pass over the socket listing: ([items: a shell or netcat that owns a TCP socket] - None when the listing
    names no process, the capture, the TCP ports this host listens on, the connected sockets whose peer port is a
    mining pool's) - (None, None, set(), []) without a socket listing."""
    stream, rel, _tool = network_connections.sockets(report.directory)
    if not rel:
        return None, None, set(), []
    items, named, listening, pool = [], False, set(), []
    pool_ports = network_connections.POOL_PORTS | network_connections.POOL_PORTS_SHARED
    for r in stream:
        if r['proto'] not in ('tcp', 'sctp'):
            continue
        if r['state'] == 'LISTEN':
            listening.add(r['lport'])
        elif r['state'] in ('ESTABLISHED', 'SYN_SENT') and r['pport'].isdigit() and int(r['pport']) in pool_ports and len(pool) < POOL_SOCKETS_MAX:
            pool.append((r['state'], r['lport'], r['paddr'], int(r['pport']), r['process'], r['pid']))
        if not r['process']:
            continue
        named = True
        name = r['process'].lower()
        if (name in SHELLS or name in NETCATS) and r['state'] != 'LISTEN' and not network_connections.is_loopback(r['paddr']) and len(items) < sc.ITEMS_MAX:
            items.append(sc.item(r['process'], f"holds a TCP socket to {r['paddr']}:{r['pport']} (pid {r['pid']})", kind='Process', where=rel,
                                 link=sc._kinds.link(r['process'], 'network_connections', tab='network', query=f"filters=remote={r['paddr']}", title='Network > Connections, the sockets with this peer')))
        elif name in NETCATS and r['state'] == 'LISTEN' and len(items) < sc.ITEMS_MAX:
            items.append(sc.item(r['process'], f"listens on {r['laddr']}:{r['lport']} (pid {r['pid']})", kind='Process', where=rel))
    return (items if named else None), rel, listening, pool


def pool_connections(pool, listening, rel, procs, pkgs):
    """P14's result from the sockets on a pool port: outgoing (the local port is not one this host listens on), to a
    public address. What is listed and how grave it is follows the port and where the program comes from."""
    by_pid = {str(p.get('PID')): p for p in procs or []}
    items, seen, medium, skipped, private = [], set(), False, 0, 0
    for state, lport, paddr, pport, process, pid in pool:
        if lport in listening or (process, pid, paddr, pport) in seen:
            continue
        seen.add((process, pid, paddr, pport))
        if not network_connections.is_public(paddr):
            private += 1
            continue
        kind, why = origin(by_pid[pid], pkgs) if pid in by_pid else ('', '')
        own_port = pport in network_connections.POOL_PORTS
        if not own_port and kind != 'none':
            skipped += 1
            continue
        medium = medium or (own_port and kind == 'none')
        port_text = 'a port mining pools use' if own_port else 'a port mining pools and ordinary software use'
        program = f"; its program is not from a package: {why}" if kind == 'none' else (f"; its program is from a package{' (' + why + ')' if why else ''}" if kind == 'package' else '; where its program comes from is not known')
        if len(items) < sc.ITEMS_MAX:
            label = process or 'a process ss does not name'
            items.append(sc.item(label, f"{'is connecting' if state == 'SYN_SENT' else 'is connected'} to {paddr}:{pport}, {port_text}{' (pid ' + pid + ')' if pid else ''}{program}", kind='Process', where=rel,
                                 link=sc._kinds.link(label, 'network_connections', tab='network', query=f"filters=remote={paddr}", title='Network > Connections, the sockets with this peer')))
    rest = [f"{n} {what}" for n, what in ((skipped, 'to a port ordinary software uses too, from a program that is packaged or not known'), (private, 'to a private address')) if n]
    return sc.judged('P14', items, f"read from {rel}" + ('; on such a port and not listed: ' + ', '.join(rest) if rest else '') + ('' if procs is not None else '; no process listing, so no program could be placed'),
                     severity='Medium' if medium else 'Low')


def deleted_executables(report):
    """(items outside the package directories, how many under them, any memfd, the capture) from lsof's txt lines."""
    rel = report.first(*LSOF_SOURCES)
    if not rel:
        return None

    def scan():
        odd, updates, memfd, seen = [], 0, False, set()
        for line in report.lines(rel):
            if ' txt ' not in line or ('(deleted)' not in line and 'memfd:' not in line):
                continue
            m = RE_LSOF_TXT.match(line)
            if not m or m.group(2) in seen:
                continue
            seen.add(m.group(2))
            name = m.group(3).strip()
            path = name.replace(' (deleted)', '')
            if path.startswith('/memfd:'):
                memfd = True
                if len(odd) < sc.ITEMS_MAX:
                    odd.append(sc.item(m.group(1), f"pid {m.group(2)} runs from memory only ({path.split(' ')[0]}): no file on disk ever held it", kind='Process', where=rel))
            elif path.startswith(PACKAGE_DIRS):
                updates += 1
            elif len(odd) < sc.ITEMS_MAX:
                odd.append(sc.item(m.group(1), f"pid {m.group(2)} runs {path}, which was deleted", kind='Process', where=rel))
        return odd, updates, memfd, rel
    return sc.scan_once('lsof-txt', report, [rel], scan)


def unit_checks(report):
    """([items], the files read) of the units loaded from outside the systemd directories or starting a suspicious
    program; (None, looked) without either input."""
    status = report.first('sos_commands/systemd/systemctl_status_--all')
    unit_files = [f for f in report.glob('etc/systemd/system/*.service') + report.glob('etc/systemd/system/*/*.service') + report.glob('etc/systemd/user/*.service')][:500]
    if not status and not unit_files:
        return None, ['sos_commands/systemd/systemctl_status_--all', 'etc/systemd/system/*.service']
    items = []
    if status:
        unit = ''
        for line in report.lines(status):
            m = RE_UNIT.match(line)
            if m:
                unit = m.group(1)
                continue
            m = RE_LOADED.match(line)
            if m and unit:
                path = m.group(1).strip()
                if path.startswith('/') and not path.startswith(UNIT_DIRS) and len(items) < sc.ITEMS_MAX:
                    items.append(sc.item(unit, f"loaded from {path}, outside the systemd directories", kind='Unit', where=status))
                unit = ''
    for rel in unit_files:
        for line in report.lines(rel):
            m = RE_EXEC.match(line)
            if m:
                why = suspicious(m.group(1))
                if why and len(items) < sc.ITEMS_MAX:
                    items.append(sc.item(rel.rsplit('/', 1)[-1], f"starts a command that {why}", kind='Unit', where=rel))
    return items, ([status] if status else []) + unit_files


def preload(report):
    items, read = [], []
    if report.has('etc/ld.so.preload'):
        read.append('etc/ld.so.preload')
        for line in report.lines('etc/ld.so.preload'):
            for lib in line.split('#')[0].replace(':', ' ').split():
                items.append(sc.item(lib, 'preloaded into every dynamically linked process', kind='Library', where='etc/ld.so.preload'))
    for rel in ('environment', 'etc/environment'):
        if not report.has(rel):
            continue
        read.append(rel)
        for line in report.lines(rel):
            key, _, value = line.strip().partition('=')
            if key.replace('export ', '').strip() == 'LD_PRELOAD' and value.strip().strip('"\''):
                for lib in value.strip().strip('"\'').replace(':', ' ').split():
                    items.append(sc.item(lib, 'LD_PRELOAD in the environment' + (' sos ran in' if rel == 'environment' else ' of every login'), kind='Library', where=rel))
    return items, read


def unsigned_modules(report):
    """The names of the modules modinfo shows without a signer (at most 20), or [] when modinfo is not there."""
    names = []
    for rel in (report.glob('sos_commands/kernel/modinfo_*') or [])[:40]:
        name, signed = '', False
        for line in report.lines(rel):
            if line.startswith('filename:'):
                if name and not signed and len(names) < 20:
                    names.append(name)
                name, signed = os.path.basename(line.split(':', 1)[1].strip()).split('.ko')[0], False
            elif line.startswith(('signer:', 'sig_id:', 'signature:')):
                signed = True
        if name and not signed and len(names) < 20:
            names.append(name)
    return names


def evaluate(directory):
    report = sc.Report(directory)
    out = []
    shells, ps_looked, procs = process_checks(report, out)
    pkgs = package_map(report) if procs is not None else {}

    # P3: a reverse shell in the process listing, or a shell that owns a socket
    sock_items, sock_rel, listening, pool = socket_scan(report)
    if shells is None and sock_items is None:
        out.append(sc.missing('P3', 'No process listing and no socket listing that names processes in this sosreport', ps_looked + network_connections.LOOKED[:1]))
    else:
        note = ' and '.join(x for x in ((ps_looked[0] if shells is not None else ''), (sock_rel if sock_items is not None else '')) if x)
        out.append(sc.judged('P3', (shells or []) + (sock_items or []), f"read from {note}" + ('' if sock_items is not None else '; the socket listing names no process, so only the command lines were judged')))

    deleted = deleted_executables(report)
    if deleted is None:
        out.append(sc.missing('P4', 'No open-files listing in this sosreport', list(LSOF_SOURCES[:3]), 'sos ran without the process plugin\'s lsof, or lsof timed out'))
    else:
        odd, updates, memfd, rel = deleted
        out.append(sc.judged('P4', odd, f"read from {rel}" + (f"; {updates} more run a deleted file under a package directory: an update waiting for a restart" if updates else ''), severity='High' if memfd else None))

    units, files = unit_checks(report)
    out.append(sc.missing('P7', 'No unit listing in this sosreport', files, 'sos ran without the systemd plugin') if units is None else sc.judged('P7', units, f"read from {', '.join(files[:2])}" + (f" and {len(files) - 2} more" if len(files) > 2 else '')))

    libs, read = preload(report)
    if not read:
        out.append(sc.missing('P8', 'No environment and no ld.so.preload in this sosreport', ['environment', 'etc/environment', 'etc/ld.so.preload']))
    else:
        out.append(sc.judged('P8', libs, f"read from {', '.join(read)}" + ('' if 'etc/ld.so.preload' in read else '; sos does not copy /etc/ld.so.preload, so only the LD_PRELOAD variable was judged')))

    rc = report.first('etc/rc.d/rc.local', 'etc/rc.local')
    if not rc:
        out.append(sc.missing('P9', 'No rc.local in this sosreport', ['etc/rc.d/rc.local', 'etc/rc.local'], 'the host has none, or sos ran without the services plugin'))
    else:
        cmds = [l.strip() for l in report.lines(rc) if l.strip() and not l.strip().startswith('#') and l.strip() not in RC_STOCK]
        bad = [why for why in (suspicious(c) for c in cmds) if why]
        out.append(sc.judged('P9', [sc.item(program_of(c) or 'a command', suspicious(c) and f"a command that {suspicious(c)}" or 'runs as root at every boot', kind='Command', where=rc) for c in cmds[:50]],
                             f"{len(cmds)} command{'s' if len(cmds) != 1 else ''} in {rc}", severity='High' if bad else None, total=len(cmds)))

    taint = report.text('proc/sys/kernel/tainted', 40).strip()
    if not taint.lstrip('-').isdigit():
        out.append(sc.missing('P10', 'No kernel taint value in this sosreport', ['proc/sys/kernel/tainted'], 'sos ran without the kernel plugin'))
    else:
        flags = [f for f in decode_taint(taint) if f['bit'] in TAINT_MODULE_BITS]
        modules = unsigned_modules(report) if flags else []
        items = [sc.item(f"{f['letter']} ({f['text']})", 'set in the taint value ' + taint, kind='Taint flag', where='proc/sys/kernel/tainted') for f in flags]
        items += [sc.item(m, 'modinfo shows no signer for this module', kind='Kernel module', where='sos_commands/kernel/modinfo_*') for m in modules]
        out.append(sc.judged('P10', items, f"the taint value is {taint}", severity='High' if any(TAINT_MODULE_BITS[f['bit']] == 'High' for f in flags) else None))

    va = report.first(*RPM_VA)
    if not va:
        out.append(sc.missing('P11', 'No `rpm -Va` output in this sosreport', list(RPM_VA[:2]), 'sos verifies the installed files only when asked: sos report -k rpm.rpmva=on'))
    else:
        items, lines = [], 0
        for line in report.lines(va):
            lines += 1
            m = RE_RPM_V.match(line.strip())
            if m and m.group(2) != 'c' and '5' in m.group(1) and m.group(3).startswith(PROGRAM_DIRS) and len(items) < sc.ITEMS_MAX:
                items.append(sc.item(m.group(3), f"the content differs from the package's ({m.group(1)})", kind='File', where=va))
        if not lines:    # rpm -Va prints a line for every changed file, the configuration included: an empty capture is a command that was cut, not a clean host
            out.append(sc.missing('P11', 'No `rpm -Va` output in this sosreport', [va], 'the capture is empty: rpm -Va was cut short or failed, so nothing was verified'))
        else:
            out.append(sc.judged('P11', items, f"{lines} lines of {va}: " + ('no program differs from its package' if not items else 'configuration files and files outside the program directories are not listed')))

    pkg = report.first('sos_commands/rpm/package-data')
    rows = [l.split('\t') for l in report.lines(pkg)] if pkg else []
    rows = [r for r in rows if len(r) >= 7]
    if not rows:
        out.append(sc.missing('P12', 'No package list with signatures in this sosreport', ['sos_commands/rpm/package-data'], 'sos ran without the rpm plugin, or its package list has no signature column' if not pkg else 'the capture has no signature column (an old sos)'))
    else:
        unsigned = [r for r in rows if r[6].strip() in ('(none)', '') and not r[0].startswith('gpg-pubkey')]
        out.append(sc.judged('P12', [sc.item(r[0], f"no signature; vendor {r[3].strip() or 'not set'}", kind='Package', where=pkg) for r in unsigned], f"{len(rows)} packages read"))

    sysctl = report.first('sos_commands/kernel/sysctl_-a')
    aslr = None
    if sysctl:
        for line in report.lines(sysctl):
            if line.startswith('kernel.randomize_va_space'):
                aslr = line.split('=', 1)[-1].strip()
                break
    if aslr is None:
        aslr = report.text('proc/sys/kernel/randomize_va_space', 16).strip() or None
    if aslr is None:
        out.append(sc.missing('P13', 'No kernel.randomize_va_space in this sosreport', ['sos_commands/kernel/sysctl_-a', 'proc/sys/kernel/randomize_va_space'], 'sos ran without the kernel plugin'))
    else:
        out.append(sc.judged('P13', [sc.item('kernel.randomize_va_space', f"{aslr}: " + ('no randomisation' if aslr == '0' else 'the heap is not randomised'), kind='Kernel setting', where=sysctl or 'proc/sys/kernel/randomize_va_space')] if aslr != '2' else [],
                             f"kernel.randomize_va_space = {aslr}"))
    # P14: a connection to a mining pool's port; P15: a program from no package that keeps a CPU busy
    if not sock_rel:
        out.append(sc.missing('P14', 'No socket listing in this sosreport', network_connections.LOOKED, 'sos ran without the networking plugin, or ss and netstat were not installed'))
    else:
        out.append(pool_connections(pool, listening, sock_rel, procs, pkgs))
    out.append(sc.missing('P15', 'No process listing in this sosreport', ps_looked, 'sos ran without the process plugin') if procs is None else high_cpu(procs, ps_looked[0], pkgs))
    # P16: a shell or a tool under a web server or a database; P17: a request-capture or tunnelling service
    out.append(under_servers(report, procs))
    out.append(sc.missing('P17', 'No process listing in this sosreport', ps_looked, 'sos ran without the process plugin') if procs is None else capture_contacts(procs, ps_looked[0]))
    order = {f'P{n}': n for n in range(1, 18)}    # P6 is J1 of Scheduled Jobs
    return sorted(out, key=lambda r: order[r['id']])


def parse(directory):
    return sc.page_result(evaluate(directory), PAGE, directory, ACTIONS)


def findings(directory):
    return sc.recalled(PAGE, directory, parse)
