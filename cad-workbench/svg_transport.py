"""Compressed representations of immutable, revision-addressed drawing SVGs."""
from collections import OrderedDict
import gzip
from threading import Lock

_variants = OrderedDict()
_guard = Lock()
_building = tuple(Lock() for _ in range(16))
_LIMIT = 16 * 1024 * 1024


def compressed(path, digest):
    # Requests for the same drawing share a compression even on a cold cache.
    with _building[hash(digest) % len(_building)]:
        with _guard:
            if digest in _variants:
                _variants.move_to_end(digest)
                return _variants[digest]
        body = gzip.compress(path.read_bytes(), compresslevel=3, mtime=0)
        if len(body) <= _LIMIT:
            with _guard:
                _variants[digest] = body
                total = sum(map(len, _variants.values()))
                while total > _LIMIT or len(_variants) > 64:
                    total -= len(_variants.popitem(last=False)[1])
        return body
