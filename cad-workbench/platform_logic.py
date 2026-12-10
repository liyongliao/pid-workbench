"""Platform and system scoped cause/effect tables. The downloadable CSV is the stored source."""
import csv
import hashlib
import io
import os
import re
import tempfile
import threading
from functools import lru_cache

FIELDS = '平台 系统 来源文件 修订 记录类型 输入编号 输出编号 位号 中文说明 原文 级别 图号 原表位置 标记 信号所属平台'.split()
SYSTEMS = ('ESD', 'F&G')
SECTIONS = ('输入', '输出', '关系', '说明')
LOCK = threading.RLock()
LIMIT = 24 * 1024 * 1024


def csv_bytes(rows):
    stream = io.StringIO(newline='')
    writer = csv.writer(stream)
    writer.writerow(FIELDS)
    writer.writerows(rows)
    return stream.getvalue().encode('utf-8-sig')


def template(platform, system):
    rows = []
    for kind, cause, effect in [('输入','I001',''), ('输出','','O001'), ('关系','I001','O001')]:
        rows.append([platform, system, '', '', kind, cause, effect, '', '', '', '', '', '', '', ''])
    return csv_bytes(rows)


def table_path(root, platform, system):
    # Use a digest so arbitrary platform display names can never form paths.
    if system not in SYSTEMS or not platform:
        raise ValueError('请选择平台和系统')
    key = platform if re.fullmatch(r'[A-Z][A-Z0-9_-]{0,63}', platform) else '~' + hashlib.sha256(platform.encode()).hexdigest()
    return root / 'site/logic' / key / (system + '.csv')


def stamp(path):
    try:
        s = path.stat()
        return (s.st_ino, s.st_mtime_ns, s.st_size)
    except FileNotFoundError:
        return ()


def revision(path):
    return '-'.join(map(str, stamp(path)))


def read_csv(raw, platform, system):
    if not 0 < len(raw) <= LIMIT:
        raise ValueError('文件须在 24 MB 以内')
    try:
        rows = csv.reader(io.StringIO(raw.decode('utf-8-sig'), newline=''), strict=True)
        if next(rows, []) != FIELDS:
            raise ValueError('表头与模板不符，请使用 UTF-8 CSV 模板')
        result = dict(causes=[], effects=[], actions=[], notes=[])
        causes, effects, pairs = {}, {}, set()
        for row in rows:
            if not any(row):
                continue
            line = rows.line_num
            def fail(message):
                raise ValueError(f'第 {line} 行：{message}')
            if len(row) != len(FIELDS):
                fail('列数与表头不符')
            p, s, source, rev, kind, cin, out, tag, name, original, level, drawing, cell, mark, signal_platform = (x.strip() for x in row)
            if (p, s) != (platform, system):
                fail('平台或系统与所选目标不符')
            if kind not in SECTIONS or not source or not cell:
                fail('请填写有效的记录类型、来源文件和原表位置')
            if kind in ('输入', '输出'):
                is_input = kind == '输入'
                lookup, key = (causes, cin) if is_input else (effects, out)
                if not key or key in lookup or (out if is_input else cin) or mark:
                    fail('编号为空、重复或填在错误的列')
                if not name:
                    fail('请填写中文说明')
                ident = int.from_bytes(hashlib.sha256('\0'.join((p,s,kind,key)).encode()).digest()[:6], 'big')
                lookup[key] = ident
                result['causes' if is_input else 'effects'].append(dict(id=ident, tag=tag, name=name,
                    original=original, level=level, drawing=drawing, cell=cell, platform=p, system=s, source=source, revision=rev, signalPlatform=signal_platform or p))
            elif kind == '说明':
                if not name or cin or out or mark:
                    fail('说明行请填写中文说明并留空编号和标记')
                result['notes'].append(dict(text=name, original=original, cell=cell, platform=p, system=s, source=source))
            else:
                if not cin or not out or not mark or (cin,out) in pairs:
                    fail('关系需要输入、输出、原表标记，且同一对关系只能填写一次')
                pairs.add((cin,out))
                result['actions'].append(dict(cause=cin,effect=out,mark=mark,cell=cell,line=line,meaning=name))
        if not causes or not effects or not pairs:
            raise ValueError('每份矩阵至少需要一项输入、输出和关系')
        for a in result['actions']:
            if a['cause'] not in causes or a['effect'] not in effects:
                raise ValueError(f"第 {a['line']} 行：引用了不存在的输入或输出编号")
            a['cause'], a['effect'] = causes[a['cause']], effects[a['effect']]
            del a['line']
        return result
    except (UnicodeError, csv.Error) as exc:
        raise ValueError(f'UTF-8 CSV 解析失败：{exc}') from exc


@lru_cache(maxsize=36)
def load(path, signature, platform, system):
    return read_csv(path.read_bytes(), platform, system)


def matrix_counts(doc):
    return {key:len(doc[key]) for key in ('causes','effects','actions','notes')}


def write_bytes(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        try:
            tmp.write(raw)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            os.replace(tmp.name, path)
        finally:
            if os.path.exists(tmp.name):
                os.unlink(tmp.name)


def publish(root, platform, system, raw, expected, *, validate=False, workbook=None):
    doc = read_csv(raw, platform, system)
    path = table_path(root, platform, system)
    with LOCK:
        if revision(path) != expected:
            raise ValueError('此平台系统的版本已更新，请刷新后再导入')
        if validate:
            return matrix_counts(doc)
        archive = None
        if workbook:
            name, source = workbook
            candidate = root / 'site/logic-sources' / path.parent.name / name
            if not candidate.exists():
                write_bytes(candidate, source)
                archive = candidate
        try:
            write_bytes(path, raw)
        except OSError:
            if archive:
                archive.unlink(missing_ok=True)
            raise
    return matrix_counts(doc)


def library_platforms(base, catalog):
    from management import read_json
    drawing_platforms = {row['platform'] for row in catalog if row.get('platform')}
    logic_platforms = set(read_json(base/'data/logic-platforms.json', []))
    return sorted(drawing_platforms | logic_platforms)


def snapshot(root, platforms):
    return {p:{s:v for s in SYSTEMS if (v:=revision(table_path(root,p,s)))} for p in platforms}


def document(root, base, platforms):
    from site_config import logic_document
    combined = dict(causes=[],effects=[],actions=[],notes=[])
    legacy = logic_document(base)
    # Earlier installations kept one matrix with equipment platform attribution on inputs.
    # A named source book owns its full matrix, including signals received from other platforms.
    source = legacy.get('source', '')
    known = set(platforms) | {v.get('platform','') for v in legacy.get('causes',())}
    named = next((p for p in sorted(filter(None,known),key=lambda item:(-len(item),item))
                  if re.search(r'(?<![A-Z0-9])'+re.escape(p)+r'(?![A-Z0-9])',source,re.I)), None)
    for p in platforms:
        for s in SYSTEMS:
            path = table_path(root,p,s)
            sig = stamp(path)
            if sig:
                doc = load(path,sig,p,s)
            elif s == 'ESD' and legacy:
                if named and p != named:
                    continue
                inputs = [v for v in legacy.get('causes',()) if named or v.get('platform')==p]
                ids = {v['id'] for v in inputs}
                actions = [v for v in legacy.get('actions',()) if v['cause'] in ids]
                outputs = {v['effect'] for v in actions}
                doc = dict(causes=inputs,actions=actions,
                           effects=[v for v in legacy.get('effects',()) if named or v['id'] in outputs],
                           notes=legacy.get('notes',()) if inputs else [])
                doc = {k:[dict(x, system=s, platform=p, signalPlatform=x.get('platform',p), source=source)
                          if k != 'actions' else x for x in values] for k,values in doc.items()}
            else:
                continue
            for k in combined:
                combined[k].extend(doc[k])
    return combined
