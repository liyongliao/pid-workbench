import unittest
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from cad_legacy_text import verified_utf8


def dxf(version,rows,codepage=b'ANSI_936'):
    pairs=[(0,b'SECTION'),(2,b'HEADER'),(9,b'$ACADVER'),(1,version),
           (9,b'$DWGCODEPAGE'),(3,codepage),(0,b'ENDSEC'),(0,b'SECTION'),(2,b'ENTITIES')]
    for handle,value in rows:pairs.extend([(0,b'TEXT'),(5,handle),(1,value)])
    pairs.extend([(0,b'ENDSEC'),(0,b'EOF')])
    return b''.join(str(k).encode()+b'\r\n'+v+b'\r\n' for k,v in pairs)


class LegacyConversionTests(unittest.TestCase):
    def test_only_native_field_matches_are_recoded(self):
        source='文字'.encode('gbk');unit='°'.encode()
        native=dxf(b'AC1018',[(b'12',source),(b'14',b'\xA1\xE3')])
        new=dxf(b'AC1032',[(b'12',source),(b'14',unit)])
        self.assertEqual(verified_utf8(new,native,b'AC1018'),new.replace(source,'文字'.encode()))
        with self.assertRaisesRegex(ValueError,'核对'):
            verified_utf8(new,native.replace(b'12\r\n',b'88\r\n'),b'AC1018')

    def test_version_and_code_page_must_come_from_native_reference(self):
        value='标注'.encode('gbk')
        new=dxf(b'AC1032',[(b'12',value)])
        for witness in [dxf(b'AC1032',[(b'12',value)]),dxf(b'AC1018',[(b'12',value)],b'OTHER')]:
            with self.assertRaises(ValueError):verified_utf8(new,witness,b'AC1018')
