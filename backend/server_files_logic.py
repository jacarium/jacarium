"""
What the app decides for Files and the Run panel on a server (backend/server_files.py) - and nothing that runs:
which interpreter a file or a code block gets, and one user's own settings and trust.

  - pick() / block_target() / pick_for_block() / runnable_infos(): the desktop app's rules
    (electron/interpreters.cjs pick, electron/run-blocks.cjs), over the interpreters the RUNNER found in its own
    image. A server has no user-defined interpreters: nobody names a program here.
  - UserStore: one account's file `<account home>/.jacarium/server-files.json` (0600) - "Run files from",
    "Run in", the interpreter choices and defaults, whether the Files section shows, and the TRUST the account
    gave: for its folder (asked once, before anything in it runs or a terminal opens) and, per document, the
    hashes of the code blocks it allowed with "Always for this document". It is in the app's data volume, which
    the runner never sees: a program a user runs cannot grant itself trust.

Pure: no process is started and no file of a user's Files folder is touched in this module.
"""
import hashlib
import json
import os
import re
import threading

LANGUAGES = [
    {'id': 'python', 'label': 'Python', 'extensions': ['.py', '.pyw'], 'kinds': ['python']},
    {'id': 'javascript', 'label': 'JavaScript', 'extensions': ['.js', '.mjs', '.cjs'], 'kinds': ['node']},
    {'id': 'shell', 'label': 'Shell', 'extensions': ['.sh', '.bash', '.zsh'], 'kinds': ['bash', 'zsh', 'sh']},
    {'id': 'ruby', 'label': 'Ruby', 'extensions': ['.rb'], 'kinds': ['ruby']},
    {'id': 'perl', 'label': 'Perl', 'extensions': ['.pl'], 'kinds': ['perl']},
    {'id': 'php', 'label': 'PHP', 'extensions': ['.php'], 'kinds': ['php']},
]
# a fence's info string -> (the extension the block is run as, the only kinds that may run it or None)
INFO_LANGUAGES = {
    'bash': ('.bash', None), 'sh': ('.sh', None), 'shell': ('.sh', None), 'zsh': ('.zsh', None),
    'python': ('.py', None), 'py': ('.py', None), 'python3': ('.py', None),
    'js': ('.js', None), 'javascript': ('.js', None), 'mjs': ('.mjs', None), 'cjs': ('.cjs', None), 'node': ('.js', ['node']),
    'ruby': ('.rb', None), 'rb': ('.rb', None), 'perl': ('.pl', None), 'pl': ('.pl', None), 'php': ('.php', None),
}
NEVER = frozenset(['text', 'txt', 'plain', 'plaintext', 'output', 'console', 'terminal', 'session', 'shell-session', 'shellsession',
                   'sh-session', 'log', 'none', 'nohighlight'])
CWD_MODES = ('file', 'root')
RUN_IN = ('output', 'terminal')
TERMINAL_CWD = ('root', 'file')
MAX_CHOICES = 500
MAX_TRUST_DOCUMENTS = 500
MAX_TRUST_HASHES = 500
HASH = re.compile(r'^[0-9a-f]{64}$')
DOCUMENT_ID = re.compile(r'^[\w:.@-]{1,128}$', re.ASCII)


def extension_of(name):
    base = str(name or '').rsplit('/', 1)[-1]
    dot = base.rfind('.')
    return base[dot:].lower() if dot > 0 else ''


def language_of(name):
    ext = extension_of(name)
    return next((l['id'] for l in LANGUAGES if ext and ext in l['extensions']), None)


def language_label(language):
    return next((l['label'] for l in LANGUAGES if l['id'] == language), language or '')


def candidates_for(name, detected):
    ext = extension_of(name)
    language = language_of(name)
    if not language:
        return []
    kinds = next(l['kinds'] for l in LANGUAGES if l['id'] == language)
    mine = [d for d in detected if language in (d.get('languages') or []) and (not d.get('extensions') or ext in d['extensions'])]
    order = {id(d): n for n, d in enumerate(mine)}
    return sorted(mine, key=lambda d: (kinds.index(d['kind']) if d.get('kind') in kinds else 99, order[id(d)]))


def folders_above(rel):
    segments = str(rel or '').split('/')[:-1]
    return ['/'.join(segments[:n]) for n in range(len(segments), -1, -1)]


def pick(rel, detected, choices=None, defaults=None):
    """{ interpreter, reason: 'file'|'folder'|'default'|'auto'|'none', folder?, language, candidates }"""
    choices = choices or {}
    defaults = defaults or {}
    language = language_of(rel)
    candidates = candidates_for(rel, detected)
    by_id = lambda value: next((c for c in candidates if c['id'] == value), None)   # noqa: E731
    base = {'language': language, 'candidates': candidates, 'folder': None}
    if not language or not candidates:
        return {**base, 'interpreter': None, 'reason': 'none'}
    own = by_id((choices.get('files') or {}).get(rel))
    if own:
        return {**base, 'interpreter': own, 'reason': 'file'}
    for folder in folders_above(rel):
        chosen = by_id(((choices.get('folders') or {}).get(folder) or {}).get(language))
        if chosen:
            return {**base, 'interpreter': chosen, 'reason': 'folder', 'folder': folder}
    preferred = by_id(defaults.get(language))
    if preferred:
        return {**base, 'interpreter': preferred, 'reason': 'default'}
    return {**base, 'interpreter': candidates[0], 'reason': 'auto'}


def missing_choice(rel, detected, choices):
    """The interpreter CHOSEN for this file (or a folder above it) when the runner does not have it: { id, path, scope }."""
    language = language_of(rel)
    known = {d['id'] for d in detected}
    path_of = lambda value: value[len('detected:'):] if value.startswith('detected:') else value   # noqa: E731
    own = (choices.get('files') or {}).get(rel)
    if own and own not in known:
        return {'id': own, 'path': path_of(own), 'scope': 'file'}
    for folder in folders_above(rel):
        chosen = ((choices.get('folders') or {}).get(folder) or {}).get(language)
        if chosen and chosen not in known:
            return {'id': chosen, 'path': path_of(chosen), 'scope': 'folder', 'folder': folder}
    return None


def info_language(info):
    first = next((p for p in re.split(r'[\s,{}]+', str(info or '').strip()) if p), '')
    return first.lstrip('.').lower()[:64] if first.startswith('.') else first.lower()[:64]


def block_target(info):
    """{ info, ext, kinds, language } for a fence a server can run, else None (a transcript never is: NEVER)."""
    name = info_language(info)
    if not name or name in NEVER or name not in INFO_LANGUAGES:
        return None
    ext, kinds = INFO_LANGUAGES[name]
    return {'info': name, 'ext': ext, 'kinds': kinds, 'language': language_of(f'block{ext}')}


def pick_for_block(target, detected, choices=None, defaults=None, folder=None):
    rel = f"{f'{folder}/' if folder else ''}block{target['ext']}"
    result = pick(rel, detected, choices if folder is not None else {}, defaults)
    if not target['kinds']:
        return result
    candidates = [c for c in result['candidates'] if c.get('kind') in target['kinds']]
    interpreter = result['interpreter'] if result['interpreter'] in candidates else (candidates[0] if candidates else None)
    reason = 'none' if not interpreter else result['reason'] if interpreter is result['interpreter'] else 'auto'
    return {**result, 'candidates': candidates, 'interpreter': interpreter, 'reason': reason}


def runnable_infos(detected, defaults=None):
    return [name for name in INFO_LANGUAGES if pick_for_block(block_target(name), detected, {}, defaults)['interpreter']]


def runnable_extensions(detected):
    return sorted({ext for l in LANGUAGES if any(l['id'] in (d.get('languages') or []) for d in detected) for ext in l['extensions']
                   if candidates_for(f'x{ext}', detected)})


def read_shares(path):
    """The central server's own record of who owns what is shared (jacarium-central/share-permissions.js):
    { cloudDocumentId: { ownerId, permissions } }. {} when there is none (no central server, nothing shared)."""
    try:
        with open(path, encoding='utf-8') as handle:
            raw = json.load(handle)
    except (OSError, ValueError):
        return {}
    return {key: rec for key, rec in raw.items() if isinstance(rec, dict) and isinstance(rec.get('ownerId'), str)} if isinstance(raw, dict) else {}


def _name_of(identity):
    return str(identity or '').split('@')[0][:80]


def document_standing(record, shares, identity):
    """WHOSE a document is, decided from what the SERVER holds - never from what the page says:

      record    the document's row in the account's synchronised data (backend/sync_store.py; None: the server
                has never been given this document)
      shares    read_shares(): the central server's record of owners
      identity  the account's identity on the central server (central_ticket.machine_id_for)

    Answers { 'foreign': None | { 'reason': 'shared' | 'unknown', 'by' }, 'content': the server's copy of the text }.
    A document the server does not know is not the user's own as far as the server can tell: it is asked about
    every time, like one that is shared with the user. The page may add to this ("last edited by someone else",
    which only the page knows) and can never take away from it."""
    body = record.get('body') if isinstance(record, dict) and not record.get('deleted') else None
    if not isinstance(body, dict):
        return {'foreign': {'reason': 'unknown', 'by': ''}, 'content': None}
    content = body.get('content') if isinstance(body.get('content'), str) else None
    cloud = body.get('cloudDocumentId') if isinstance(body.get('cloudDocumentId'), str) and body.get('cloudDocumentId') else None
    recorded = shares.get(cloud) if cloud else None
    owner = recorded['ownerId'] if recorded else body.get('ownerId') if (cloud or body.get('inCloud') is True) else None
    if recorded is None and (cloud or body.get('inCloud') is True) and not isinstance(owner, str):
        return {'foreign': {'reason': 'shared', 'by': ''}, 'content': content}   # (shared, and nobody the server knows owns it)
    if isinstance(owner, str) and owner != identity:
        return {'foreign': {'reason': 'shared', 'by': _name_of(owner)}, 'content': content}
    return {'foreign': None, 'content': content}


def block_in_document(text, content):
    """Is this code in the server's copy of the document? (An "Always" covers a block of THAT document: a page
    that names another document for the code of a shared one gets no further than this.)"""
    if not isinstance(text, str) or not isinstance(content, str):
        return False
    # (line by line without the indentation: a block inside a list item is indented in the document and not in
    # what is run. The exact text is what the hash covers; this only places it in the document.)
    def lines(value):
        return '\n'.join(line.strip(' \t\r') for line in value.split('\n'))
    wanted = lines(text).strip('\n')
    return bool(wanted.strip()) and wanted in lines(content)


def block_hash(language, text):
    """What "the block as it was trusted" is compared by: the renderer's hashBlock (src/utils/runBlocks.js)."""
    return hashlib.sha256(f'{language}\n{text}'.encode('utf-8', 'surrogatepass')).hexdigest()


def _plain(value):
    return value if isinstance(value, dict) else {}


class UserStore:
    """One account's settings and trust. Every change is written at once (a temp file, then a rename)."""

    _locks = {}
    _locks_guard = threading.Lock()

    def __init__(self, home):
        self.path = os.path.join(home, '.jacarium', 'server-files.json')
        with UserStore._locks_guard:
            self.lock = UserStore._locks.setdefault(self.path, threading.RLock())

    def load(self):
        try:
            with open(self.path, encoding='utf-8') as handle:
                raw = _plain(json.load(handle))
        except (OSError, ValueError):
            raw = {}
        choices = _plain(raw.get('choices'))
        files = {k: v for k, v in _plain(choices.get('files')).items() if isinstance(k, str) and isinstance(v, str)}
        folders = {}
        for folder, by_language in _plain(choices.get('folders')).items():
            kept = {k: v for k, v in _plain(by_language).items() if isinstance(v, str)}
            if kept:
                folders[folder] = kept
        trust = {}
        for key, hashes in _plain(raw.get('blockTrust')).items():
            kept = [h for h in (hashes if isinstance(hashes, list) else []) if isinstance(h, str) and HASH.match(h)]
            if kept:
                trust[key] = kept[-MAX_TRUST_HASHES:]
        return {
            'cwd': raw.get('cwd') if raw.get('cwd') in CWD_MODES else 'file',
            'runIn': raw.get('runIn') if raw.get('runIn') in RUN_IN else 'output',
            'terminalCwd': raw.get('terminalCwd') if raw.get('terminalCwd') in TERMINAL_CWD else 'root',
            'defaults': {k: v for k, v in _plain(raw.get('defaults')).items() if isinstance(v, str)},
            'choices': {'files': files, 'folders': folders},
            'folderTrusted': raw.get('folderTrusted') is True,
            'blockTrust': trust,
            'visible': raw.get('visible') is True,
        }

    def save(self, settings):
        os.makedirs(os.path.dirname(self.path), mode=0o700, exist_ok=True)
        temp = f'{self.path}.{os.getpid()}.{threading.get_ident()}.tmp'
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as handle:
            json.dump(settings, handle)
        os.replace(temp, self.path)

    def update(self, change):
        """change(settings) mutates the loaded settings; they are saved and returned."""
        with self.lock:
            settings = self.load()
            change(settings)
            self.save(settings)
            return settings

    def remember_blocks(self, key, hashes):
        def change(settings):
            trust = settings['blockTrust']
            previous = trust.pop(key, [])
            merged = list(dict.fromkeys([*previous, *[h for h in hashes if isinstance(h, str) and HASH.match(h)]]))
            trust[key] = merged[-MAX_TRUST_HASHES:]
            for old in list(trust)[:max(0, len(trust) - MAX_TRUST_DOCUMENTS)]:
                del trust[old]
        return self.update(change)
