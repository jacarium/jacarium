"""
The interpreters of the runner: what its image provides, found on the runner's own PATH (JACARIUM_RUN_PATH, else
PATH) - nothing is installed, chosen or defined by a user here. The table is the desktop app's
(electron/interpreters.cjs LANGUAGES), without what a server image never carries. Each one found is asked for its
version once (an argument array, a few seconds at most); the app is handed the list and names an interpreter by
the id it got here - never a path - and command_for() builds the argument array: [binary, ...prefix, file].
"""
import os
import re
import subprocess

LANGUAGES = [
    {'id': 'python', 'label': 'Python', 'extensions': ['.py', '.pyw'], 'runners': [{'kind': 'python', 'binaries': r'^python(3(\.\d+)?)?$', 'prefix': [], 'env': {'PYTHONUNBUFFERED': '1'}}]},
    {'id': 'javascript', 'label': 'JavaScript', 'extensions': ['.js', '.mjs', '.cjs'], 'runners': [{'kind': 'node', 'binaries': r'^node$', 'prefix': []}]},
    {'id': 'shell', 'label': 'Shell', 'extensions': ['.sh', '.bash', '.zsh'], 'runners': [
        {'kind': 'bash', 'binaries': r'^bash$', 'prefix': [], 'extensions': ['.sh', '.bash']},
        {'kind': 'zsh', 'binaries': r'^zsh$', 'prefix': [], 'extensions': ['.zsh', '.sh']},
        {'kind': 'sh', 'binaries': r'^sh$', 'prefix': [], 'extensions': ['.sh']},
    ]},
    {'id': 'ruby', 'label': 'Ruby', 'extensions': ['.rb'], 'runners': [{'kind': 'ruby', 'binaries': r'^ruby$', 'prefix': []}]},
    {'id': 'perl', 'label': 'Perl', 'extensions': ['.pl'], 'runners': [{'kind': 'perl', 'binaries': r'^perl$', 'prefix': []}]},
    {'id': 'php', 'label': 'PHP', 'extensions': ['.php'], 'runners': [{'kind': 'php', 'binaries': r'^php$', 'prefix': []}]},
]
KIND_LABEL = {'python': 'Python', 'node': 'Node.js', 'bash': 'Bash', 'zsh': 'Zsh', 'sh': 'sh', 'ruby': 'Ruby', 'perl': 'Perl', 'php': 'PHP'}
VERSION_ARGS = {'perl': ['-e', 'print $^V'], 'sh': None}
MAX_FOUND = 64


def search_path():
    raw = os.environ.get('JACARIUM_RUN_PATH') or os.environ.get('PATH') or '/usr/local/bin:/usr/bin:/bin'
    return [d for d in raw.split(':') if d and os.path.isabs(d)]


def parse_version(text):
    line = next((l for l in str(text or '').splitlines() if re.search(r'\d+\.\d+', l)), '')
    match = re.search(r'(\d+\.\d+(?:\.\d+)?(?:[-+.\w]*)?)', line)
    return match.group(1).rstrip('),;')[:40] if match else ''


def _version(path, kind, identity):
    args = VERSION_ARGS.get(kind, ['--version'])
    if not args:
        return ''
    try:
        done = subprocess.run([path, *args], capture_output=True, timeout=4, stdin=subprocess.DEVNULL,
                              env={'PATH': ':'.join(search_path()), 'LANG': 'C.UTF-8'}, check=False, cwd='/', **identity)
        return parse_version((done.stdout + b'\n' + done.stderr).decode('utf-8', 'replace'))
    except (OSError, subprocess.SubprocessError):
        return ''


def detect(identity=None):
    """[{ id, kind, languages, extensions, name, label, path, version, source, prefix, env }] in the PATH's order."""
    identity = identity or {}
    runners = [runner for language in LANGUAGES for runner in language['runners']]
    found, seen = [], set()
    for directory in search_path():
        try:
            names = sorted(os.listdir(directory))
        except OSError:
            continue
        matches = []
        for name in names:
            hit = next((runner for runner in runners if re.match(runner['binaries'], name)), None)
            if hit:
                matches.append((0 if name == f"{hit['kind']}3" else 1 if name == hit['kind'] else 2, name, hit))
        for _rank, name, runner in sorted(matches, key=lambda m: (m[0], m[1])):
            path = os.path.join(directory, name)
            if not (os.path.isfile(path) and os.access(path, os.X_OK)):
                continue
            key = f"{runner['kind']}:{os.path.realpath(path)}"
            if key in seen or len(found) >= MAX_FOUND:
                continue
            seen.add(key)
            version = _version(path, runner['kind'], identity)
            base = f"{KIND_LABEL.get(runner['kind'], runner['kind'])}{f' {version}' if version else ''}"
            found.append({
                'id': f'detected:{path}', 'kind': runner['kind'],
                'languages': [l['id'] for l in LANGUAGES if any(r['kind'] == runner['kind'] for r in l['runners'])],
                'extensions': runner.get('extensions'), 'name': base, 'label': f'{base} ({directory})', 'path': path,
                'version': version, 'source': 'path', 'tag': '', 'prefix': runner['prefix'], 'env': runner.get('env', {}),
            })
    return found


def command_for(interpreter, script):
    return {'file': interpreter['path'], 'args': [*interpreter.get('prefix', []), script], 'env': dict(interpreter.get('env') or {})}
