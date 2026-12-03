import json
from pathlib import Path
import tempfile
import unittest

from assembly_identity import known, record_append
from management import read_json,write_json
from vault import clone,initialize_empty,sha


class AssemblyIdentityTests(unittest.TestCase):
    def test_legacy_reference_only_release_migrates_and_a_geometry_edit_breaks_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            vault=initialize_empty(Path(tmp))
            base=vault.view('baseline')
            def drawing(lib,vertices,targets):
                f=lib/'output/d1/drawing.json'
                write_json(f,dict(code='PRP-PR-1',items=vertices,references=[dict(handle='AA',targets=targets)]))
                validators={'d1/drawing.json':sha(f)}
                write_json(lib/'data/validators.json',validators)
                return validators
            first=drawing(base,[1],[])
            def release(id,parent,kind,changed):
                lib=vault.view(id)
                clone(vault.view(parent),lib)
                with vault.transaction() as db:
                    db.execute('INSERT INTO releases VALUES(?,?,?,?,?,?)',(id,parent,'a','0',kind,json.dumps(changed)))
                return lib
            legacy=release('old','baseline','upload',['new'])
            second=drawing(legacy,[1],['new'])
            self.assertEqual(known(vault,legacy,second)['d1'],[second['d1/drawing.json'],first['d1/drawing.json']])
            new=release('next','old','upload',['another'])
            third=drawing(new,[1],['new','another'])
            record_append(vault,legacy,new,{'d1','another'},'another')
            self.assertEqual(known(vault,new,third)['d1'],[third['d1/drawing.json'],first['d1/drawing.json']])
            edited=release('edit','next','batch',['d1'])
            fourth=drawing(edited,[2],['new','another'])
            self.assertEqual(known(vault,edited,fourth),{})
            unrelated=release('foreign','edit','upload',['other'])
            fifth=drawing(unrelated,[3],['other'])
            record_append(vault,edited,unrelated,{'d1','other'},'other')
            self.assertEqual(known(vault,unrelated,fifth),{})
