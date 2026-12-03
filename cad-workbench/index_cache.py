"""Coordinate derived CAD index writes between HTTP requests and import workers."""
import contextlib
import errno
import hashlib
import json
import os
import time


def read(path, legend_key):
    if path is None:
        return None
    try:
        data = json.loads(path.read_bytes())
    except (FileNotFoundError, ValueError):
        return None
    if isinstance(data, dict) and data.get('legendKey', '') == legend_key:
        return data


@contextlib.contextmanager
def building(path):
    if path is None:
        yield
        return
    # Separate object and mark namespaces: a mark builder may request its object index.
    folder = path.parent.parent / '.build-locks' / path.parent.name
    folder.mkdir(parents=True, exist_ok=True)
    stripe = hashlib.sha256(path.name.encode()).hexdigest()[:2]
    with (folder / stripe).open('a+b') as stream:
        if os.name == 'nt':
            import msvcrt
            stream.seek(0)
            while True:
                try:
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError as exc:
                    if exc.errno not in (errno.EACCES, errno.EDEADLK):
                        raise
                    time.sleep(.05)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX)
        yield
