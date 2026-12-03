"""Quality values for the two representations served by the workbench."""
import re


def compression_weights(header):
    weights = {}
    for entry in header.lower().split(','):
        name, separator, parameter = entry.strip().partition(';')
        name = name.strip()
        if name == 'x-gzip':
            name = 'gzip'
        if name not in ('gzip', 'identity', '*'):
            continue
        quality = 1.
        if separator:
            match = re.fullmatch(r'\s*q\s*=\s*(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)\s*', parameter)
            quality = float(match[1]) if match else 0.
        weights[name] = quality
    gzip_q = weights.get('gzip', weights.get('*', 0))
    identity_q = weights.get('identity', 0 if weights.get('*') == 0 else 1)
    return gzip_q, identity_q
