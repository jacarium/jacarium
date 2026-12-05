#!/usr/bin/env python3
"""
`jacarium-server files import`: a tar stream on stdin is unpacked into ONE user's folder, by a process that IS
that user in the runner (the operator's command starts it with the user's uid and gid, no capability) - so the
kernel, not this file, keeps it inside what the user may write, and what it makes belongs to the user.

    python3 -I importer.py <folder> [--to <sub>] [--force] [--max-bytes N] [--max-files N]

What it takes: regular files and directories, under relative paths. What it refuses, ending the import: a symbolic
or hard link, a device, a FIFO, an absolute path, a `..`, a path that would go through a symbolic link already in
the folder, more bytes or more files than the limits. What it leaves out, saying so: the names the Files panel
never shows (.git, node_modules, .ssh ...), and - unless --force - a file that is already there. Files are made
0600 (0700 when the original was executable), directories 0700.

Prints one line of JSON at the end: { ok, written, skippedExisting, skippedExcluded, bytes, error? }.
"""
import json
import os
import stat as statmod
import sys
import tarfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
try:
    from fslib import EXCLUDED_NAMES   # noqa: E402
except Exception:   # noqa: BLE001 - the list is a convenience; the checks below do not depend on it
    EXCLUDED_NAMES = frozenset(['.git', '.ssh', '.git-credentials', 'node_modules', '.trash'])


class Refused(Exception):
    pass


def parts_of(name):
    if name.startswith('/') or '\\' in name or '\x00' in name:
        raise Refused(f'not a relative path: {name!r}')
    parts = [p for p in name.split('/') if p not in ('', '.')]
    if any(p == '..' for p in parts):
        raise Refused(f'a path with "..": {name!r}')
    if any(len(p.encode('utf-8', 'surrogateescape')) > 255 for p in parts):
        raise Refused(f'a name longer than 255 bytes: {name!r}')
    return parts


def real_directory(root, parts, create):
    """root/parts..., every step a real directory (never a link); made 0700 when missing."""
    path = root
    for part in parts:
        path = os.path.join(path, part)
        try:
            st = os.lstat(path)
        except FileNotFoundError:
            if not create:
                raise Refused(f'no such folder: {path}') from None
            os.mkdir(path, 0o700)
            continue
        if not statmod.S_ISDIR(st.st_mode):
            raise Refused(f'{path} is in the way and is not a folder')
    return path


def unpack(stream, root, sub='', force=False, max_bytes=2 << 30, max_files=200000):
    result = {'ok': True, 'written': 0, 'skippedExisting': 0, 'skippedExcluded': 0, 'bytes': 0}
    st = os.lstat(root)
    if not statmod.S_ISDIR(st.st_mode) or st.st_uid != os.geteuid():
        raise Refused(f'{root} is not a folder of this user')
    base = real_directory(root, parts_of(sub), create=True)
    with tarfile.open(fileobj=stream, mode='r|*') as archive:
        for member in archive:
            parts = parts_of(member.name)
            if not parts:
                continue
            if member.issym() or member.islnk():
                raise Refused(f'a link: {member.name} (links are not imported; copy what they point to)')
            if not (member.isreg() or member.isdir()):
                raise Refused(f'not a file or a folder: {member.name}')
            if any(p in EXCLUDED_NAMES for p in parts):
                result['skippedExcluded'] += 1
                continue
            if member.isdir():
                real_directory(base, parts, create=True)
                continue
            if result['written'] + result['skippedExisting'] >= max_files:
                raise Refused(f'more than {max_files} files')
            if result['bytes'] + member.size > max_bytes:
                raise Refused(f'more than {max_bytes} bytes')
            folder = real_directory(base, parts[:-1], create=True)
            target = os.path.join(folder, parts[-1])
            try:
                existing = os.lstat(target)
            except FileNotFoundError:
                existing = None
            if existing is not None:
                if not statmod.S_ISREG(existing.st_mode):
                    raise Refused(f'{target} is in the way and is not a file')
                if not force:
                    result['skippedExisting'] += 1
                    continue
            source = archive.extractfile(member)
            temporary = target + '.jacarium-tmp'
            fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o700 if member.mode & 0o100 else 0o600)
            left = member.size
            try:
                with os.fdopen(fd, 'wb') as out:
                    while left > 0:
                        chunk = source.read(min(left, 1 << 20))
                        if not chunk:
                            break
                        out.write(chunk)
                        left -= len(chunk)
                os.replace(temporary, target)
            except BaseException:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                raise
            result['written'] += 1
            result['bytes'] += member.size - left
    return result


def main(argv):
    if not argv or argv[0].startswith('-'):
        print(json.dumps({'ok': False, 'error': 'usage: importer.py <folder> [--to sub] [--force] [--max-bytes N] [--max-files N]'}))
        return 2
    root, rest, options = argv[0], argv[1:], {}
    while rest:
        flag = rest.pop(0)
        if flag == '--force':
            options['force'] = True
        elif flag in ('--to', '--max-bytes', '--max-files') and rest:
            value = rest.pop(0)
            options[{'--to': 'sub', '--max-bytes': 'max_bytes', '--max-files': 'max_files'}[flag]] = value if flag == '--to' else int(value)
        else:
            print(json.dumps({'ok': False, 'error': f'unknown option {flag}'}))
            return 2
    os.umask(0o077)
    try:
        result = unpack(sys.stdin.buffer, root, **options)
    except Refused as refused:
        print(json.dumps({'ok': False, 'error': str(refused)}))
        return 1
    except (OSError, tarfile.TarError) as error:
        print(json.dumps({'ok': False, 'error': f'{type(error).__name__}: {error}'}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
