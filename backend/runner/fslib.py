"""
The Files library of the server's runner: ONE user's folder, listed, moved and - the text files - read and written.

This is the Python counterpart of electron/fs-library.cjs (the desktop app's library), with the same rules, the
same answers and the same error codes, so the same Files UI drives both (src/storage/fsLibrary.js):

  - every call names a file or a folder RELATIVE to the root, POSIX separators; resolve_inside() refuses
    anything that is not a plain path below the root: not a string, too long, a NUL, a backslash, a drive
    letter, a leading '/', a '.', '..' or empty segment, an excluded name (.git, node_modules, .trash ...), a
    path that leaves the root through a symbolic link (the real path of the directory holding the entry must be
    the root's real path plus exactly the segments named), or an entry that is itself a symbolic link. Files are
    opened with O_NOFOLLOW on top of that;
  - "is it text" is decided on the bytes (valid UTF-8 without a NUL, or UTF-16 with a BOM); a save keeps the
    file's encoding, BOM, line endings and mode, is atomic (a temp file beside it, fsync, rename) and names the
    version the editor last saw - when the file on disk is another, nothing is written;
  - reads are size-limited, and smaller than on the desktop (LIMITS): they cross two sockets and a browser.

What differs from the desktop: there is no system trash on a server, so Delete moves the entry into the
folder's own `.trash/` (never listed, never reachable through this library; an administrator - or the user in a
terminal - restores or empties it); and there is no watcher.

Standard library only.
"""
import hashlib
import os
import re
import secrets
import stat as statmod
import time

MARKDOWN_EXTENSIONS = ('.md', '.markdown')
IMAGE_TYPES = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
    '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif',
}
PDF_TYPES = {'.pdf': 'application/pdf'}
AUDIO_TYPES = {
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
    '.opus': 'audio/ogg', '.flac': 'audio/flac', '.weba': 'audio/webm', '.webm': 'audio/webm',
}
BINARY_EXTENSIONS = frozenset([
    '.tif', '.tiff', '.heic', '.heif', '.psd', '.raw', '.cr2', '.nef', '.icns',
    '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.pages', '.numbers', '.key', '.epub',
    '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.zst', '.dmg', '.iso', '.jar', '.war',
    '.exe', '.dll', '.so', '.dylib', '.bin', '.o', '.a', '.class', '.pyc', '.wasm', '.msi', '.deb', '.rpm', '.apk', '.app',
    '.mp4', '.mov', '.avi', '.mkv',
    '.ttf', '.otf', '.woff', '.woff2', '.eot', '.sqlite', '.db',
])
EXTENSIONLESS_NAMES = frozenset([
    'makefile', 'gnumakefile', 'dockerfile', 'containerfile', 'jenkinsfile', 'gemfile', 'rakefile', 'vagrantfile', 'brewfile', 'podfile',
    'procfile', 'pipfile', 'pkgbuild', 'buck', 'build', 'workspace', 'codeowners', 'license', 'licence', 'copying', 'notice', 'authors',
    'contributors', 'changelog', 'readme', 'todo', 'version', 'commit_editmsg', 'git-rebase-todo',
])
SNIFF_BYTES = 64 * 1024
# (the desktop's list, plus two names of a server user's HOME - which is their folder: the ssh keys and the
# passwords a version control tool stores are for the terminal, and are never listed, searched, read or written
# through the Files panel)
EXCLUDED_NAMES = frozenset(['.git', '.hg', '.svn', 'node_modules', '.DS_Store', 'Thumbs.db', '.obsidian', '.trash', '.ssh', '.git-credentials'])
TRASH_NAME = '.trash'
TEMP_SUFFIX = '.jacarium-tmp'
MAX_REL_LENGTH = 1024
MAX_NAME_LENGTH = 255
LIMITS = {
    'maxFileBytes': 16 * 1024 * 1024,
    'maxImageBytes': 16 * 1024 * 1024,
    'maxPdfBytes': 32 * 1024 * 1024,
    'maxAudioBytes': 32 * 1024 * 1024,
    'hashLimitBytes': 4 * 1024 * 1024,
    'maxSearchFileBytes': 4 * 1024 * 1024,
    'listChunk': 5000,
    'maxFolders': 5000,
    'maxDepth': 24,
    'maxCount': 1000000,
    'maxSearchBytes': 32 * 1024 * 1024,
}
MEDIA_KINDS = {
    'image': (IMAGE_TYPES, 'maxImageBytes', 'image', 'show'),
    'pdf': (PDF_TYPES, 'maxPdfBytes', 'PDF', 'show'),
    'audio': (AUDIO_TYPES, 'maxAudioBytes', 'audio file', 'play'),
}
WEBM_SNIFF_BYTES = 1024 * 1024
WEBM_VIDEO_TRACK = bytes([0x83, 0x81, 0x01])
WEBM_VIDEO_CODECS = [b'V_VP8', b'V_VP9', b'V_AV1', b'V_MPEG', b'V_THEORA', b'V_MS/VFW']
NOT_TEXT = 'This file is binary or uses an unsupported encoding. Text files in UTF-8, or in UTF-16 with a byte order mark, can be opened.'
BAD_NAME = re.compile(r'[\x00-\x1f/\\:*?"<>|]')


class FsError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def fail(code, message):
    raise FsError(code, message)


def extname(name):
    """'.md' for 'a.md', '' for '.env' and 'Makefile' (Node's path.extname)."""
    base = str(name or '').rsplit('/', 1)[-1]
    dot = base.rfind('.')
    return base[dot:] if dot > 0 else ''


def is_excluded_name(name):
    return name in EXCLUDED_NAMES or name.endswith(TEMP_SUFFIX)


def file_kind_of(name):
    ext = extname(name).lower()
    if ext in MARKDOWN_EXTENSIONS:
        return 'markdown'
    if ext in IMAGE_TYPES:
        return 'image'
    if ext in PDF_TYPES:
        return 'pdf'
    if ext in AUDIO_TYPES:
        return 'audio'
    if ext in BINARY_EXTENSIONS:
        return 'binary'
    return 'text'


def is_text_name(name):
    return file_kind_of(name) in ('markdown', 'text')


def megabytes(count):
    mb = count / (1024 * 1024)
    return str(round(mb)) if mb >= 10 else f'{mb:.1f}'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def webm_has_video(head):
    return WEBM_VIDEO_TRACK in head or any(codec in head for codec in WEBM_VIDEO_CODECS)


def parse_relative(rel):
    """The segments of a relative POSIX path ('' is the root: []), or FsError('invalid-path')."""
    if not isinstance(rel, str):
        fail('invalid-path', 'The path is not text.')
    if rel == '':
        return []
    if len(rel) > MAX_REL_LENGTH:
        fail('invalid-path', 'The path is too long.')
    if '\0' in rel or '\\' in rel:
        fail('invalid-path', 'The path contains a character that is not allowed.')
    if rel.startswith('/') or re.match(r'^[a-zA-Z]:', rel):
        fail('invalid-path', 'Only paths inside the folder are allowed.')
    segments = rel.split('/')
    for segment in segments:
        if segment in ('', '.', '..'):
            fail('invalid-path', 'Only paths inside the folder are allowed.')
        if len(segment) > MAX_NAME_LENGTH or len(segment.encode('utf-8', 'surrogatepass')) > MAX_NAME_LENGTH:
            fail('invalid-path', 'A name in the path is too long.')
        if is_excluded_name(segment):
            fail('invalid-path', 'That folder or file is not part of the library.')
    return segments


def new_file_name(name):
    if name.startswith('.') or extname(name) != '' or name.lower() in EXTENSIONLESS_NAMES:
        return name
    return f'{name}.md'


def valid_name(name, file=False):
    if not isinstance(name, str):
        fail('invalid-name', 'The name is not text.')
    trimmed = name.strip()
    if not trimmed:
        fail('invalid-name', 'The name is empty.')
    if len(trimmed) > MAX_NAME_LENGTH or len(trimmed.encode('utf-8', 'surrogatepass')) > MAX_NAME_LENGTH:
        fail('invalid-name', 'The name is too long.')
    if BAD_NAME.search(trimmed):
        fail('invalid-name', 'The name contains a character that is not allowed in file names (/ \\ : * ? " < > |).')
    if trimmed in ('.', '..'):
        fail('invalid-name', 'That is not a name.')
    if trimmed[-1] in '. ':
        fail('invalid-name', 'The name must not end with a dot or a space.')
    if is_excluded_name(trimmed):
        fail('invalid-name', 'That name is reserved (the library does not show it).')
    return new_file_name(trimmed) if file else trimmed


def _utf16_bom(data):
    if data[:2] == b'\xff\xfe':
        return 'utf16le'
    if data[:2] == b'\xfe\xff':
        return 'utf16be'
    return None


def sniff_text(chunk, whole=False):
    if _utf16_bom(chunk):
        return True
    if b'\0' in chunk:
        return False
    try:
        chunk.decode('utf-8')
        return True
    except UnicodeDecodeError as error:
        # (a sequence cut by the end of the chunk is not an error unless the chunk is the whole file)
        return not whole and error.start >= len(chunk) - 3 and 'unexpected end' in error.reason


def decode_file(data):
    """{ text (LF inside), raw, encoding, bom, eol, mixed } or FsError('not-text'). Strict."""
    utf16 = _utf16_bom(data)
    utf8_bom = not utf16 and data[:3] == b'\xef\xbb\xbf'
    try:
        if utf16:
            if len(data) % 2:
                raise ValueError('odd')
            raw = data[2:].decode('utf-16-le' if utf16 == 'utf16le' else 'utf-16-be')
        else:
            raw = (data[3:] if utf8_bom else data).decode('utf-8')
    except (UnicodeDecodeError, ValueError):
        fail('not-text', NOT_TEXT)
    if '\0' in raw:
        fail('not-text', NOT_TEXT)
    has_cr = '\r' in raw
    crlf = raw.count('\r\n') if has_cr else 0
    lf = raw.count('\n') - crlf if has_cr else 1
    cr = raw.count('\r') - crlf if has_cr else 0
    eol = '\r\n' if crlf > lf and crlf >= cr else '\r' if cr > lf and cr > crlf else '\n'
    mixed = has_cr and len([n for n in (crlf, lf, cr) if n > 0]) > 1
    text = raw.replace('\r\n', '\n').replace('\r', '\n') if has_cr else raw
    return {'text': text, 'raw': raw, 'encoding': utf16 or 'utf8', 'bom': bool(utf16) or utf8_bom, 'eol': eol, 'mixed': mixed}


def encode_string(string, bom=False, encoding='utf8'):
    if encoding in ('utf16le', 'utf16be'):
        body = string.encode('utf-16-le' if encoding == 'utf16le' else 'utf-16-be', 'surrogatepass')
        return (b'\xff\xfe' if encoding == 'utf16le' else b'\xfe\xff') + body
    body = string.encode('utf-8', 'surrogatepass')
    return b'\xef\xbb\xbf' + body if bom else body


def _lf(text):
    return text.replace('\r\n', '\n').replace('\r', '\n') if '\r' in text else text


def encode_file(text, bom=False, eol='\n', encoding='utf8'):
    normalised = _lf(str(text))
    return encode_string(normalised if eol == '\n' else normalised.replace('\n', eol), bom=bom, encoding=encoding)


def encode_keeping_endings(text, original, bom=False, eol='\n', encoding='utf8'):
    """Editor text over a file that MIXES line endings: untouched lines (the common head and tail) keep their own."""
    lines = _lf(str(text)).split('\n')
    old_lines, old_endings = [], []
    at = 0
    for match in re.finditer(r'\r\n|\r|\n', original):
        old_lines.append(original[at:match.start()])
        old_endings.append(match.group(0))
        at = match.end()
    old_lines.append(original[at:])
    most = min(len(lines), len(old_lines))
    head = 0
    while head < most and lines[head] == old_lines[head]:
        head += 1
    tail = 0
    while tail < most - head and lines[len(lines) - 1 - tail] == old_lines[len(old_lines) - 1 - tail]:
        tail += 1
    parts = []
    for i, line in enumerate(lines):
        parts.append(line)
        if i == len(lines) - 1:
            break
        old = i if i < head else len(old_lines) - (len(lines) - i) if i >= len(lines) - tail else -1
        parts.append(old_endings[old] if 0 <= old < len(old_endings) else eol)
    return encode_string(''.join(parts), bom=bom, encoding=encoding)


def natural_key(name):
    """Natural order, case ignored: 'file2' before 'file10'."""
    return [(0, int(part), '') if part.isdigit() else (1, 0, part.casefold()) for part in re.split(r'(\d+)', name) if part != '']


def _lstat(path):
    try:
        return os.lstat(path)
    except FileNotFoundError:
        return None


def _read_bytes(absolute, limit=None):
    """The file's bytes; a symbolic link is never followed (O_NOFOLLOW), and only a regular file is read."""
    fd = os.open(absolute, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, 'O_NONBLOCK', 0))
    try:
        if not statmod.S_ISREG(os.fstat(fd).st_mode):
            fail('invalid-path', 'That is not a file.')
        with os.fdopen(fd, 'rb', closefd=False) as handle:
            return handle.read() if limit is None else handle.read(limit)
    finally:
        os.close(fd)


class FsLibrary:
    """The library over one root (its REAL path)."""

    def __init__(self, root, limits=None):
        if not isinstance(root, str) or not os.path.isabs(root):
            fail('invalid-root', 'No folder.')
        self.root = root
        self.limits = {**LIMITS, **(limits or {})}
        self._big = {}   # absolute -> the conventions of a big file read or written here

    def _abs(self, segments):
        return os.path.join(self.root, *segments) if segments else self.root

    def resolve_inside(self, rel, kind='any', must_exist=True, allow_root=False):
        """(absolute, segments, lstat or None), proven to be inside the root; see the module's header."""
        segments = parse_relative(rel)
        if not segments:
            if not allow_root:
                fail('invalid-path', 'That is the library folder itself.')
            return self.root, segments, os.lstat(self.root)
        if len(segments) > self.limits['maxDepth']:
            fail('invalid-path', 'The folder is nested too deeply.')
        name = segments[-1]
        if kind == 'file' and not is_text_name(name):
            fail('not-text', 'Only text files can be opened and saved here.')
        if kind == 'image' and file_kind_of(name) != 'image':
            fail('not-image', 'That file is not an image the viewer shows.')
        if kind == 'media' and file_kind_of(name) not in MEDIA_KINDS:
            fail('not-media', 'That file is not an image, a PDF or an audio file.')
        parent = self._abs(segments[:-1])
        try:
            real_parent = os.path.realpath(parent, strict=True)
        except OSError:
            fail('not-found', 'The folder does not exist any more.')
        if real_parent != parent:
            fail('outside-root', 'That path leaves the library folder.')
        absolute = os.path.join(parent, name)
        st = _lstat(absolute)
        if st and statmod.S_ISLNK(st.st_mode):
            fail('outside-root', 'Symbolic links are not part of the library.')
        if not st and must_exist:
            fail('not-found', 'The folder does not exist any more.' if kind == 'folder' else 'The file does not exist any more.')
        if st and kind in ('file', 'anyfile', 'image', 'media') and not statmod.S_ISREG(st.st_mode):
            fail('invalid-path', 'That is not a file.')
        if st and kind == 'folder' and not statmod.S_ISDIR(st.st_mode):
            fail('invalid-path', 'That is not a folder.')
        return absolute, segments, st

    def _children(self, segments):
        out = []
        with os.scandir(self._abs(segments)) as entries:
            for entry in entries:
                if is_excluded_name(entry.name) or entry.is_symlink():
                    continue
                if entry.is_dir(follow_symlinks=False):
                    out.append((entry.name, True))
                elif entry.is_file(follow_symlinks=False):
                    out.append((entry.name, False))
        out.sort(key=lambda e: (not e[1], natural_key(e[0])))
        return out

    def list(self, folder='', cursor=None):
        """The DIRECT children of one folder, in chunks: { folder, folders, files, total, next }."""
        rel = folder if isinstance(folder, str) else ''
        segments = self.resolve_inside(rel, kind='folder')[1] if rel else []
        entries = self._children(segments)
        offset = cursor.get('offset') if isinstance(cursor, dict) else 0
        offset = offset if isinstance(offset, int) and offset >= 0 else 0
        chunk = entries[offset:offset + self.limits['listChunk']]
        end = offset + len(chunk)
        prefix = f"{'/'.join(segments)}/" if segments else ''
        return {
            'folder': '/'.join(segments),
            'folders': [{'path': f'{prefix}{name}'} for name, is_folder in chunk if is_folder],
            'files': [{'path': f'{prefix}{name}'} for name, is_folder in chunk if not is_folder],
            'total': len(entries),
            'next': {'token': 'offset', 'offset': end} if end < len(entries) else None,
        }

    def walk(self, start, on_folder=None, on_file=None):
        queue = [list(start)]
        visited = 0
        truncated = False
        while queue:
            segments = queue.pop(0)
            try:
                entries = self._children(segments)
            except OSError:
                continue
            for name, is_folder in entries:
                rel = segments + [name]
                if is_folder:
                    if len(rel) > self.limits['maxDepth'] or visited >= self.limits['maxFolders']:
                        truncated = True
                        continue
                    visited += 1
                    if on_folder and on_folder('/'.join(rel)) is False:
                        return {'truncated': truncated, 'stopped': True}
                    queue.append(rel)
                elif on_file and on_file('/'.join(rel)) is False:
                    return {'truncated': truncated, 'stopped': True}
        return {'truncated': truncated, 'stopped': False}

    def folders(self):
        out = []
        walked = self.walk([], on_folder=out.append)
        return {'folders': sorted(out, key=natural_key), 'truncated': walked['truncated']}

    def count(self, paths):
        files = folders = 0
        inside = [0]
        capped = False
        for rel in (paths if isinstance(paths, list) else [])[:10000]:
            try:
                _absolute, segments, st = self.resolve_inside(rel, kind='any')
            except (FsError, OSError):
                continue
            if statmod.S_ISREG(st.st_mode):
                files += 1
                continue
            if not statmod.S_ISDIR(st.st_mode):
                continue
            folders += 1

            def on_file(_rel):
                inside[0] += 1
                return inside[0] < self.limits['maxCount']
            walked = self.walk(segments, on_file=on_file)
            if walked['truncated'] or walked['stopped']:
                capped = True
        return {'files': files, 'folders': folders, 'inside': inside[0], 'capped': capped}

    def _stat_version(self, absolute):
        s = os.stat(absolute, follow_symlinks=False)
        return f'stat:{s.st_size}:{s.st_mtime_ns}:{s.st_ino}'

    def _is_big(self, size):
        return size > self.limits['hashLimitBytes']

    def read(self, rel):
        absolute, _segments, st = self.resolve_inside(rel, kind='file')
        limit = self.limits['maxFileBytes']
        if st.st_size > limit:
            fail('too-large', f'This file is too large to open here ({megabytes(st.st_size)} MB, limit {megabytes(limit)} MB).')
        before = self._stat_version(absolute) if self._is_big(st.st_size) else None
        data = _read_bytes(absolute, limit + 1)
        if len(data) > limit:
            fail('too-large', f'This file is too large to open here (limit {megabytes(limit)} MB).')
        if not sniff_text(data[:SNIFF_BYTES], whole=len(data) <= SNIFF_BYTES):
            fail('not-text', NOT_TEXT)
        decoded = decode_file(data)
        if self._is_big(len(data)):
            version = self._stat_version(absolute)
            if before and before != version:
                fail('busy', 'The file is being written by another program. Try again in a moment.')
            self._big[absolute] = {'version': version, 'bom': decoded['bom'], 'eol': decoded['eol'], 'encoding': decoded['encoding'], 'mixed': decoded['mixed']}
        else:
            version = sha(data)
        return {
            'path': rel, 'content': decoded['text'], 'version': version, 'mtimeMs': round(st.st_mtime * 1000), 'size': len(data),
            'encoding': decoded['encoding'], 'bom': decoded['bom'],
            'eol': 'crlf' if decoded['eol'] == '\r\n' else 'cr' if decoded['eol'] == '\r' else 'lf', 'mixedEol': decoded['mixed'],
        }

    def read_media(self, rel, kind='media'):
        """An image, a PDF or an audio file for its viewer: its bytes and the type its extension gives it."""
        absolute, segments, st = self.resolve_inside(rel, kind='image' if kind == 'image' else 'media')
        name = segments[-1]
        file_kind = file_kind_of(name)
        types, limit_key, noun, verb = MEDIA_KINDS[file_kind]
        limit = self.limits[limit_key]
        if st.st_size > limit:
            fail('too-large', f'This {noun} is too large to {verb} here ({megabytes(st.st_size)} MB, limit {megabytes(limit)} MB).')
        before = self._stat_version(absolute) if self._is_big(st.st_size) else None
        data = _read_bytes(absolute, limit + 1)
        if len(data) > limit:
            fail('too-large', f'This {noun} is too large to {verb} here (limit {megabytes(limit)} MB).')
        version = self._stat_version(absolute) if self._is_big(len(data)) else sha(data)
        if before and before != version:
            fail('busy', 'The file is being written by another program. Try again in a moment.')
        ext = extname(name).lower()
        if ext == '.webm' and webm_has_video(data[:WEBM_SNIFF_BYTES]):
            fail('not-media', 'This .webm file has a video track. Video files are not played here.')
        return {'path': rel, 'kind': file_kind, 'bytes': data, 'type': types[ext], 'format': 'JPEG' if ext in ('.jpg', '.jpeg') else ext[1:].upper(),
                'size': len(data), 'version': version, 'mtimeMs': round(st.st_mtime * 1000)}

    def media_kind(self, rel):
        absolute, segments, _st = self.resolve_inside(rel, kind='media')
        kind = file_kind_of(segments[-1])
        if extname(segments[-1]).lower() != '.webm':
            return {'path': rel, 'kind': kind}
        return {'path': rel, 'kind': 'video' if webm_has_video(_read_bytes(absolute, WEBM_SNIFF_BYTES)) else kind}

    def version(self, rel):
        absolute, _segments, st = self.resolve_inside(rel, kind='anyfile', must_exist=False)
        if not st:
            return {'path': rel, 'version': None}
        if self._is_big(st.st_size):
            return {'path': rel, 'version': self._stat_version(absolute), 'mtimeMs': round(st.st_mtime * 1000)}
        return {'path': rel, 'version': sha(_read_bytes(absolute)), 'mtimeMs': round(st.st_mtime * 1000)}

    def _ensure_folders(self, segments):
        if len(segments) > self.limits['maxDepth']:
            fail('invalid-path', 'The folder is nested too deeply.')
        for depth in range(1, len(segments) + 1):
            level = self._abs(segments[:depth])
            st = _lstat(level)
            if st and (statmod.S_ISLNK(st.st_mode) or not statmod.S_ISDIR(st.st_mode)):
                fail('outside-root', 'That path leaves the library folder.')
            if not st:
                os.mkdir(level)

    def _write_atomic(self, absolute, data, mode=None):
        temp = os.path.join(os.path.dirname(absolute), f'.{os.path.basename(absolute)}.{secrets.token_hex(6)}{TEMP_SUFFIX}')
        fd = None
        try:
            fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644 if mode is None else mode & 0o777)
            view = memoryview(data)
            while view:
                view = view[os.write(fd, view):]
            os.fsync(fd)
            os.close(fd)
            fd = None
            os.replace(temp, absolute)
        except BaseException:
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    pass
            try:
                os.unlink(temp)   # only ever this module's own temp file
            except OSError:
                pass
            raise

    def write(self, rel, content, expected_version=None, force=False):
        if not isinstance(content, str):
            fail('invalid-content', 'The text is missing.')
        try:
            absolute, _segments, st = self.resolve_inside(rel, kind='file', must_exist=False)
        except FsError as error:
            if not (force and error.code == 'not-found'):
                raise
            self._ensure_folders(parse_relative(rel)[:-1])
            absolute, _segments, st = self.resolve_inside(rel, kind='file', must_exist=False)
        convention = {'bom': False, 'eol': '\n', 'encoding': 'utf8'}
        original = None
        mode = None

        def convention_of(decoded):
            nonlocal original
            if decoded['mixed']:
                original = decoded['raw']
            return {'bom': decoded['bom'], 'eol': decoded['eol'], 'encoding': decoded['encoding']}

        if st:
            if st.st_size > self.limits['maxFileBytes']:
                fail('too-large', 'The file on disk is too large to be replaced from the editor.')
            if self._is_big(st.st_size):
                current_version = self._stat_version(absolute)
                if not force and expected_version and current_version != expected_version:
                    return {'ok': False, 'conflict': True, 'version': current_version}
                known = self._big.get(absolute)
                if known and known['version'] == current_version and not known['mixed']:
                    convention = {'bom': known['bom'], 'eol': known['eol'], 'encoding': known['encoding']}
                else:
                    try:
                        convention = convention_of(decode_file(_read_bytes(absolute)))
                    except FsError:
                        pass
            else:
                current = _read_bytes(absolute)
                current_version = sha(current)
                if not force and expected_version and current_version != expected_version:
                    return {'ok': False, 'conflict': True, 'version': current_version}
                try:
                    convention = convention_of(decode_file(current))
                except FsError:
                    pass
            mode = st.st_mode
        elif not force:
            return {'ok': False, 'conflict': True, 'version': None, 'deleted': True}
        data = encode_file(content, **convention) if original is None else encode_keeping_endings(content, original, **convention)
        if len(data) > self.limits['maxFileBytes']:
            fail('too-large', 'The text is larger than the library accepts for one file.')
        self._write_atomic(absolute, data, mode)
        after = os.stat(absolute, follow_symlinks=False)
        if self._is_big(len(data)):
            written = self._stat_version(absolute)
            self._big[absolute] = {'version': written, **convention, 'mixed': original is not None}
        else:
            written = sha(data)
            self._big.pop(absolute, None)
        return {'ok': True, 'path': rel, 'version': written, 'mtimeMs': round(after.st_mtime * 1000), 'size': len(data)}

    def _free_name(self, folder_absolute, name):
        ext = extname(name)
        base = name[:len(name) - len(ext)]
        for n in range(1, 1000):
            candidate = name if n == 1 else f'{base} {n}{ext}'
            if _lstat(os.path.join(folder_absolute, candidate)) is None:
                return candidate
        fail('exists', 'Too many files with that name.')

    def create_file(self, folder, name, content=''):
        folder_absolute, segments, _st = self.resolve_inside(folder if isinstance(folder, str) else '', kind='folder', allow_root=True)
        file_name = self._free_name(folder_absolute, valid_name(name, file=True))
        rel = '/'.join(segments + [file_name])
        absolute, _s, st = self.resolve_inside(rel, kind='file', must_exist=False)
        if st:
            fail('exists', f'"{file_name}" already exists in that folder.')
        data = encode_file(content if isinstance(content, str) else '')
        if len(data) > self.limits['maxFileBytes']:
            fail('too-large', 'The text is larger than the library accepts for one file.')
        fd = os.open(absolute, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)   # fails rather than replace
        try:
            view = memoryview(data)
            while view:
                view = view[os.write(fd, view):]
            os.fsync(fd)
        finally:
            os.close(fd)
        after = os.stat(absolute, follow_symlinks=False)
        return {'path': rel, 'version': sha(data), 'mtimeMs': round(after.st_mtime * 1000), 'size': len(data)}

    def create_folder(self, parent, name):
        _absolute, segments, _st = self.resolve_inside(parent if isinstance(parent, str) else '', kind='folder', allow_root=True)
        folder_name = valid_name(name)
        rel = '/'.join(segments + [folder_name])
        absolute, _s, st = self.resolve_inside(rel, kind='folder', must_exist=False)
        if st:
            fail('exists', f'"{folder_name}" already exists.')
        os.mkdir(absolute)
        return {'path': rel}

    @staticmethod
    def _assert_free(from_stat, to_absolute, label):
        existing = _lstat(to_absolute)
        if existing and not (existing.st_ino == from_stat.st_ino and existing.st_dev == from_stat.st_dev):
            fail('exists', f'"{label}" already exists there.')

    def _entry(self, rel):
        absolute, segments, st = self.resolve_inside(rel, kind='any')
        is_file = statmod.S_ISREG(st.st_mode)
        if not is_file and not statmod.S_ISDIR(st.st_mode):
            fail('invalid-path', 'That is neither a file nor a folder.')
        return absolute, segments, st, is_file

    def rename(self, rel, new_name, new_file=False):
        absolute, segments, st, is_file = self._entry(rel)
        name = valid_name(new_name, file=is_file and new_file is True)
        to_rel = '/'.join(segments[:-1] + [name])
        if to_rel == rel:
            return {'path': rel, 'from': rel, 'folder': not is_file}
        to_absolute, _s, _t = self.resolve_inside(to_rel, kind='anyfile' if is_file else 'folder', must_exist=False)
        self._assert_free(st, to_absolute, name)
        os.rename(absolute, to_absolute)
        return {'path': to_rel, 'from': rel, 'folder': not is_file}

    def move(self, rel, folder):
        absolute, segments, st, is_file = self._entry(rel)
        _dest, dest_segments, _d = self.resolve_inside(folder if isinstance(folder, str) else '', kind='folder', allow_root=True)
        name = segments[-1]
        to_rel = '/'.join(dest_segments + [name])
        if to_rel == rel:
            return {'path': rel, 'from': rel, 'folder': not is_file}
        if not is_file and to_rel.startswith(f'{rel}/'):
            fail('invalid-path', 'A folder cannot be moved into itself.')
        to_absolute, _s, _t = self.resolve_inside(to_rel, kind='anyfile' if is_file else 'folder', must_exist=False)
        self._assert_free(st, to_absolute, name)
        os.rename(absolute, to_absolute)
        return {'path': to_rel, 'from': rel, 'folder': not is_file}

    def duplicate(self, rel):
        absolute, segments, _st = self.resolve_inside(rel, kind='anyfile')
        name = segments[-1]
        ext = name[name.rfind('.'):] if name.rfind('.') > 0 else ''
        copy_name = self._free_name(os.path.dirname(absolute), f'{name[:len(name) - len(ext)]} (Copy){ext}')
        to_rel = '/'.join(segments[:-1] + [valid_name(copy_name)])
        to_absolute, _s, st = self.resolve_inside(to_rel, kind='anyfile', must_exist=False)
        if st:
            fail('exists', f'"{copy_name}" already exists there.')
        source = os.open(absolute, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            target = os.open(to_absolute, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, os.fstat(source).st_mode & 0o777)
            try:
                while True:
                    chunk = os.read(source, 1024 * 1024)
                    if not chunk:
                        break
                    view = memoryview(chunk)
                    while view:
                        view = view[os.write(target, view):]
            finally:
                os.close(target)
        finally:
            os.close(source)
        return {'path': to_rel, 'from': rel}

    def remove(self, rel):
        """A file or a folder (with what is in it) into the root's own .trash/. Never the root, never an unlink."""
        absolute, segments, _st, is_file = self._entry(rel)
        if absolute == self.root or not absolute.startswith(self.root + os.sep):
            fail('outside-root', 'That path leaves the library folder.')
        trash = os.path.join(self.root, TRASH_NAME)
        st = _lstat(trash)
        if st and (statmod.S_ISLNK(st.st_mode) or not statmod.S_ISDIR(st.st_mode)):
            fail('outside-root', 'The trash folder (.trash) of this folder is not a folder.')
        if not st:
            os.mkdir(trash, 0o700)
        slot = os.path.join(trash, f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(4)}")
        os.mkdir(slot, 0o700)
        os.rename(absolute, os.path.join(slot, segments[-1]))
        return {'path': rel, 'folder': not is_file}

    def read_all(self):
        """Every TEXT file with its text, for Find in Files: { documents, skipped, truncated }."""
        documents = []
        state = {'bytes': 0, 'skipped': 0, 'truncated': False}

        def on_file(rel):
            if not is_text_name(rel):
                return True
            absolute = self._abs(rel.split('/'))
            try:
                size = os.lstat(absolute).st_size
            except OSError:
                state['skipped'] += 1
                return True
            if size > self.limits['maxSearchFileBytes']:
                state['skipped'] += 1
                return True
            if state['bytes'] + size > self.limits['maxSearchBytes']:
                state['truncated'] = True
                return False
            try:
                one = self.read(rel)
            except FsError as error:
                if error.code != 'not-text' or file_kind_of(rel) == 'markdown':
                    state['skipped'] += 1
                return True
            except OSError:
                state['skipped'] += 1
                return True
            documents.append({'path': one['path'], 'content': one['content'], 'mtimeMs': one['mtimeMs']})
            state['bytes'] += one['size']
            return True

        walked = self.walk([], on_file=on_file)
        return {'documents': documents, 'skipped': state['skipped'], 'truncated': state['truncated'] or walked['truncated']}
