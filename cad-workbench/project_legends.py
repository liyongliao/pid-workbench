"""Serve the installed legend books and their symbol catalog."""
import os
import re
import json

BOOKS = {'old.pdf', 'new.pdf', 'manual.pdf', 'prp.pdf', 'valve-number.pdf'}
ASSETS = {'catalog.json': 'application/json', 'valves.png': 'image/png'}


def current_specifications(sheets,printed,catalog_path):
    """Count literal valve specifications in the current revision and validate links to reviewed examples."""
    from inch_dimensions import dimension,COMPACT
    try:reviewed=json.loads(catalog_path.read_bytes()).get('platforms',{}).get('PRP',{}).get('compact',{})
    except (OSError,ValueError):reviewed={}
    specs={}
    for sheet in sheets:
        if sheet['platform']!='PRP':continue
        for text,instances in printed(sheet['id']).items():
            shape=dimension(text,source=True)
            if not shape or not COMPACT.fullmatch(shape[1]):continue
            size,code=shape
            entry=specs.setdefault(code,dict(count=0,sizes={}))
            entry['count']+=len(instances)
            entry['sizes'][size]=entry['sizes'].get(size,0)+len(instances)
            example=reviewed.get(code,{}).get('typeExample') or {}
            if example.get('drawing')==sheet['id'] and example.get('code')==sheet['code']:
                if any(h==example.get('handle') and raw==example.get('label') for h,raw,_ in instances):
                    entry['hasExample']=True
    return specs


def asset_signature(stat):
    return stat.st_ino, stat.st_ctime_ns, stat.st_mtime_ns, stat.st_size


def byte_range(header, size):
    match = re.fullmatch(r'bytes=([0-9]*)-([0-9]*)', header.strip(), re.I)
    if not match or not any(match.groups()):
        return None
    left, right = match.groups()
    if len(left) > 20 or len(right) > 20:
        return None
    start = int(left) if left else max(0, size - int(right))
    end = min(int(right), size - 1) if left and right else size - 1
    if start > end or start >= size:
        raise ValueError('所请求的范围超出图例文件')
    return start, end


def serve(handler, directory, name):
    file = directory / name
    if name not in BOOKS | ASSETS.keys() or not file.is_file():
        return handler.send({'error': '图例资料未安装'}, 404)
    if name in ASSETS:
        stat = file.stat()
        return handler.cached((name, asset_signature(stat)), file.read_bytes, ASSETS[name])

    # Keep all byte positions relative to the PDF itself, including requests from
    # viewers which also advertise support for gzip. Use the same fd after a replacement.
    stream = file.open('rb')
    try:
        stat = os.fstat(stream.fileno())
        size = stat.st_size
        etag = '"%x-%x-%x-%x"' % (stat.st_ino, stat.st_ctime_ns, stat.st_mtime_ns, size)
        headers = {'ETag': etag, 'Cache-Control': 'private, no-cache, must-revalidate',
                   'Accept-Ranges': 'bytes', 'Vary': 'Cookie'}
        validators = [v.strip().removeprefix('W/') for v in handler.headers.get('If-None-Match', '').split(',')]
        if '*' in validators or etag in validators:
            handler.send_response(304)
            for key, value in headers.items():
                handler.send_header(key, value)
            return handler.end_headers()
        header = handler.headers.get('Range', '')
        if handler.headers.get('If-Range', etag) != etag:
            header = ''
        try:
            span = byte_range(header, size)
        except ValueError:
            return handler.send(b'', 416, 'application/pdf', headers={**headers, 'Content-Range': f'bytes */{size}'})
        if span:
            start, end = span
            stream.seek(start)
            headers['Content-Range'] = f'bytes {start}-{end}/{size}'
            return handler.send(stream.read(end - start + 1), 206, 'application/pdf', headers=headers)
        if hasattr(handler, 'stream_binary'):
            handler.stream_binary(stream, 'application/pdf', headers)
            stream = None  # WSGI owns the file until the client finishes reading.
        else:
            handler.send(stream.read(), ctype='application/pdf', headers=headers)
    finally:
        if stream is not None:
            stream.close()
