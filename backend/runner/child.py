"""
The last step before a user's program starts in the runner: `python -I -S child.py [--tty FD] -- program args...`.

It gives up what the program must not have, then becomes the program (execv: the same pid, an argument ARRAY -
no shell reads a command line here):
  - no_new_privs (Linux prctl): nothing this program starts can gain privileges through a set-uid or
    file-capability binary, whatever the container was started with;
  - with --tty: a session of its own with that pseudo-terminal as its controlling terminal (os.login_tty), so a
    shell has job control and closing the terminal hangs up what runs in it.
"""
import os
import sys


def no_new_privs():
    if not sys.platform.startswith('linux'):
        return
    try:
        import ctypes
        ctypes.CDLL(None, use_errno=True).prctl(38, 1, 0, 0, 0)   # PR_SET_NO_NEW_PRIVS
    except Exception:   # noqa: BLE001 - an old libc: the container's own no-new-privileges still applies
        pass


def main(argv):
    tty = None
    if argv and argv[0] == '--tty':
        tty = int(argv[1])
        argv = argv[2:]
    if not argv or argv[0] != '--' or len(argv) < 2:
        sys.stderr.write('usage: child.py [--tty FD] -- program [args...]\n')
        return 2
    no_new_privs()
    os.umask(0o077)
    if tty is not None:
        os.login_tty(tty)
    try:
        os.execv(argv[1], argv[1:])
    except OSError as error:
        sys.stderr.write(f'The program could not be started: {error.strerror}\n')
        return 127 if error.errno == 2 else 126
    return 126


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
