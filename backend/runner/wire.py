"""
The frames the app and the runner exchange (and the runner's supervisor and its per-user agents): a 4-byte
big-endian length, then that many bytes of UTF-8 JSON - one object per frame. Bytes travel as base64 inside the
object (a viewer file is size-limited well below MAX_FRAME). Standard library only: the runner has no packages.
"""
import json
import struct

MAX_FRAME = 96 * 1024 * 1024
HEADER = struct.Struct('>I')


class WireError(Exception):
    pass


def encode(message):
    body = json.dumps(message, separators=(',', ':'), ensure_ascii=False).encode('utf-8', 'surrogatepass')
    if len(body) > MAX_FRAME:
        raise WireError('frame too large')
    return HEADER.pack(len(body)) + body


def send(sock, message, lock=None):
    data = encode(message)
    if lock is None:
        sock.sendall(data)
        return
    with lock:
        sock.sendall(data)


def _read_exact(sock, count):
    parts = []
    while count:
        chunk = sock.recv(min(count, 1024 * 1024))
        if not chunk:
            raise EOFError('closed')
        parts.append(chunk)
        count -= len(chunk)
    return b''.join(parts)


def receive(sock):
    """One message (a dict), EOFError when the peer closed, WireError for anything that is not a frame."""
    (length,) = HEADER.unpack(_read_exact(sock, HEADER.size))
    if length > MAX_FRAME:
        raise WireError('frame too large')
    try:
        message = json.loads(_read_exact(sock, length).decode('utf-8', 'surrogatepass'))
    except ValueError as error:
        raise WireError('not JSON') from error
    if not isinstance(message, dict):
        raise WireError('not an object')
    return message


class Decoder:
    """Frames out of bytes as they arrive (the supervisor's non-blocking sockets)."""

    def __init__(self):
        self.buffer = bytearray()

    def feed(self, data):
        self.buffer += data
        out = []
        while True:
            if len(self.buffer) < HEADER.size:
                return out
            (length,) = HEADER.unpack_from(self.buffer, 0)
            if length > MAX_FRAME:
                raise WireError('frame too large')
            if len(self.buffer) < HEADER.size + length:
                return out
            raw = bytes(self.buffer[HEADER.size:HEADER.size + length])
            del self.buffer[:HEADER.size + length]
            out.append(raw)
