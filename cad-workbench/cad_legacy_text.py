"""Recover legacy text bytes copied by LibreDWG into an otherwise UTF-8 DXF."""
import codecs
import io
import os
import re
import subprocess
import tempfile
from pathlib import Path

LEGACY={b'AC1014':'r14',b'AC1015':'r2000',b'AC1018':'r2004'}


def text_fields(data):
    stream=io.BytesIO(data)
    kind=handle=header=b''
    while raw_code:=stream.readline():
        value_at=stream.tell()
        line=stream.readline()
        if not line:raise ValueError('DXF 组码缺少对应值')
        code=raw_code.strip();value=line.rstrip(b'\r\n')
        if code==b'0':
            kind=value;handle=header=b''
        elif kind==b'SECTION' and code==b'9':
            header=value
        elif kind!=b'SECTION' and code in (b'5',b'105') and not handle:
            handle=value
        if not value.isascii():
            yield (kind,handle,header,code,value),value_at,value_at+len(value)


def verified_utf8(modern,legacy,source_version):
    header=legacy.partition(b'ENDSEC')[0]
    def variable(name,group):
        m=re.search(rb'(?m)^ *9\r?\n\$'+name+rb'\r?\n *'+group+rb'\r?\n([^\r\n]+)',header)
        return m[1].strip() if m else b''
    page=re.fullmatch(rb'ANSI_([0-9]{3,5})',variable(b'DWGCODEPAGE',b'3'))
    if variable(b'ACADVER',b'1')!=source_version or not page:
        raise ValueError('LibreDWG 原版本 DXF 缺少可核对的文字代码页')
    try:codec=codecs.lookup('cp'+page[1].decode()).name
    except LookupError:raise ValueError('LibreDWG 原版本 DXF 的文字代码页暂未支持')
    witness={key for key,_,_ in text_fields(legacy)}
    at=0;parts=[]
    for key,start,end in text_fields(modern):
        value=key[-1]
        if key in witness:
            try:new=value.decode(codec).encode('utf-8')
            except UnicodeDecodeError:raise ValueError('LibreDWG 原版本字段与其声明的文字代码页不符')
            if new!=value:
                parts.extend((modern[at:start],new));at=end
        else:
            # Fields LibreDWG has already converted correctly remain byte-identical.
            try:value.decode('utf-8')
            except UnicodeDecodeError:raise ValueError('LibreDWG 产生无效 UTF-8，同一源图元和组码未能核对；可使用 ODA 转换器')
    parts.append(modern[at:])
    result=b''.join(parts)
    result.decode('utf-8')
    return result


def repair_conversion(dwg,dxf,tool):
    with dwg.open('rb') as stream:source_version=stream.read(6)
    version=LEGACY.get(source_version)
    if not version:return
    modern=dxf.read_bytes()
    try:modern.decode('utf-8');return
    except UnicodeDecodeError:pass
    # Request the original version only as a witness. Keep the R2018 entity
    # structure, positions, handles and already-UTF-8 fields used by the importer.
    with tempfile.TemporaryDirectory(dir=dxf.parent,prefix='cad-codepage-') as tmp:
        native=Path(tmp)/'source.dxf'
        subprocess.run([str(tool),'-y','--as',version,'-o',str(native),str(dwg)],check=True,timeout=300)
        normalized=verified_utf8(modern,native.read_bytes(),source_version)
        result=Path(tmp)/'normalized.dxf';result.write_bytes(normalized);os.replace(result,dxf)
