import unittest
from types import SimpleNamespace
import support
from pipe_locations import find


class PipeLocationsTests(unittest.TestCase):
    def test_exact_pipe_numbers_and_document_scope(self):
        label = '1/2"-AI-4-018-A6'
        numbered = {'handle': 'N', 'entity': 'INSERT', 'attributes': [{'key': 'LN_TAG', 'value': label}]}
        mentioned = {'handle': 'T', 'texts': ['保留管线 '+label+' 接口']}
        partial = {'handle': 'X', 'texts': [label+'-PP', '11/2"-AI-4-018-A6', '接 1 '+label]}
        docs = [{'id': name, 'team': team, 'platform': platform, 'code': code, 'title': name,
                 'references': [], 'search': label} for name, team, platform, code in (
                    ('a', '工艺', 'PRP', 'DD-DWG-PRP-PR-101'),
                    ('b', '工艺', 'PRP', 'MD(DD)-DWG-PRP-PR-101'),
                    ('c', '安全', 'PRP', 'PRP-SA-2'),
                    ('d', '工艺', 'WHPE', 'WHPE-PR-2'))]
        docs[0]['references'] = [{'handle': 'R', 'targets': ['b', 'c']}]
        store = SimpleNamespace(catmap={d['id']: d for d in docs}, catalog=docs, validators={}, assembly_digests={'b':'original'},
                                drawing=lambda _: {'items': [numbered, mentioned, partial]})
        result = find(store, 'a', label.replace('"', '″'))['drawings']
        self.assertEqual([r['id'] for r in result], ['b'])
        self.assertEqual(result[0]['hits'], [{'handle':'N','role':'attribute'}, {'handle':'T','role':'mention'}])
        self.assertEqual(result[0]['fromRefs'], [{'handle':'R','unique':False}])
        self.assertTrue(result[0]['sameNumber'])
        self.assertEqual(result[0]['assemblyDigest'], 'original')
        self.assertEqual(find(store, 'a', '1"-N2-38051-A2AG')['number'], '1"-N2-38051-A2AG')
        for bad in ('X"-N2-38051-A2AG', 'PF-4-018', '2"BA1CJ', 'PRP-V-101', '1/2"'):
            with self.assertRaises(ValueError):
                find(store, 'a', bad)
