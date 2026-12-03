import tempfile
import unittest
from pathlib import Path

import support
from cad_blocks import load_blocks
from management import write_json
from search_index import SearchIndex


class SourceBlocks(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name)
        self.record = dict(id='d001', code='PRP-01', title='测试图', platform='PRP', entityCount=260,
                           equipment=[dict(handle='E', tag='PRP-SDV-1001', name='切断阀')])
        self.path = self.base / 'output/d001/drawing.json'
        self.items = [dict(entity='INSERT', handle=f'{i:X}', block='dplug-c' if i % 2 else 'DPLUG-C')
                      for i in range(250)]
        self.items.extend([
            dict(entity='TEXT',handle='F21',texts=['DPLUG-C'],block='DPLUG-C'),
            dict(entity='INSERT',handle='F22',block='*X23'),
            dict(entity='INSERT',handle='F23',block='VAVLE G F'),
            dict(entity='INSERT',handle='F24',block='1'),
            dict(entity='INSERT',handle='F25',block='SDV-1001'),
        ])
        write_json(self.path, {'items': self.items})
        self.index = SearchIndex([self.record], lambda _:[], blocks=lambda _:load_blocks(
            self.base,self.record,self.base,'one'))

    def test_exact_insert_names_preserve_original_spelling_handle_and_pagination(self):
        summary = self.index.search('Dplug-c','PRP','',prepare_marks=lambda:self.fail('块名搜索意外启动了 DXF 解析'))
        sheet = summary['drawings'][0]
        self.assertEqual((summary['equipmentTotal'],sheet['markTotal'],len(sheet['marks'])), (0,250,80))
        rows=[]
        for offset in (0,101,202):
            page=self.index.search('Dplug-c','','',blocks_only=True,drawing='d001',offset=offset,limit=101)
            rows.extend(page['drawings'][0]['marks'])
        self.assertCountEqual([(r['handle'],r['text']) for r in rows],[(it['handle'],it['block']) for it in self.items[:250]])
        self.assertTrue(all(r['entity']=='INSERT' for r in rows))
        for query in ('DPLUG-*','DPLUG','DPLUGC','?X23','*X23','VAVLE  G F'):
            self.assertFalse(self.index.search(query,'PRP','',blocks_only=True)['drawings'])
        self.assertEqual(self.index.search('vavle g f','PRP','')['drawings'][0]['marks'][0]['handle'],'F23')
        self.assertFalse(self.index.search('DPLUG-C','CEPD','',blocks_only=True)['drawings'])

    def test_revisions_and_equipment_have_independent_identities(self):
        first=load_blocks(self.base,self.record,self.base,'one')
        write_json(self.path, {'items':[dict(entity='INSERT',handle='F',block='new name')]})
        self.assertEqual(load_blocks(self.base,self.record,self.base,'one'),first)
        updated=load_blocks(self.base,self.record,self.base,'two')
        self.assertEqual((updated.digest,updated.names),('two',{'new name':[('new name',['F'])]}))
        self.assertEqual(self.index.equipment_for(self.record),self.record['equipment'])
        hit=self.index.search('SDV-1001','PRP','')
        self.assertEqual([r['handle'] for r in hit['equipment']],['E'])
        self.assertEqual([m['handle'] for d in hit['drawings'] for m in d['marks']],['F25'])
