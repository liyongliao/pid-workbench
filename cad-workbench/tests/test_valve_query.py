import unittest

import support
from search_index import SearchIndex
from valve_locations import locations
from valve_query import parse_query


class ValveQueryTests(unittest.TestCase):
    def setUp(self):
        self.a=dict(id='a',code='PRP-PR-1001',title='测试图纸',platform='PRP',entityCount=20)
        self.b=dict(self.a,id='b',team='机械')
        self.c=dict(self.a,id='c',platform='CEPD')
        def spec(h,t,b='CAD 双向句柄'):
            return dict(handle=h,text=t,role='spec',association=b)
        def field(h,t,r):
            return dict(handle=h,text=t,role=r,association='CAD 双向句柄')
        bodies={'A':dict(kind='阀门',title='球阀',tag='V-1234A',labels=[
                        spec('1','0.50"BS2CSI'),spec('2','2"QQ7ZCX','图面位置'),
                        spec('7','1/2"QQ7ZCX','邻近候选'),spec('8','8"-IA-SS-01'),
                        field('C1','V','function'),field('C2','1234A','loop')]),
                'B':dict(kind='阀门',title='截止阀',labels=[spec('3','1/2"QQ7ZCX')]),
                'C':dict(kind='保护元件',title='爆破片',labels=[spec('4','1/2"BS2CSI')]),
                'D':dict(kind='阀门',title='球阀',labels=[spec('5','1.5"BS2CSI','源管段端点与图面位置')]),
                'E':dict(kind='阀门',title='球阀',labels=[spec('6','4"X6"')])}
        owners={'1':'A','2':'A','3':'B','4':'C','5':'D','6':'E','8':'A','C1':'A','C2':'A'}
        data=dict(platform='PRP',items=[dict(handle=h,entity='INSERT',block='Valve') for h in bodies])
        self.rows=locations(data,dict(objects=bodies,owners=owners))
        self.index=SearchIndex([self.a,self.b,self.c],valves=lambda _:self.rows)

    def test_actual_body_and_fields_are_exact_and_the_evidence_is_kept(self):
        for q in ('球阀 0.5英寸BS2CSI','1/2″BS2CSI 球阀','球阀 1/2" BS2CSI','PRP-V-1234A 球阀 0.50"BS2CSI'):
            got=self.index.search(q,'PRP','工艺')
            self.assertTrue(got['valveQuery']);self.assertFalse(got['equipment'])
            m,=got['drawings'][0]['marks'];self.assertEqual(m['handle'],'A')
            self.assertEqual(m['fields'][0],dict(handle='1',text='0.50"BS2CSI',basis='CAD 双向句柄',role='spec'))
            if 'V-1234A' in q:self.assertEqual([f['handle'] for f in m['fields']],['1','C1','C2'])
        for q,handles in [('球阀 BS2CSI',['A','D']),('球阀 1 1/2"',['D']),('球阀 4"×6"',['E']),('球阀 V1234A',['A'])]:
            marks=self.index.search(q,'','工艺')['drawings'][0]['marks']
            self.assertEqual([m['handle'] for m in marks],handles)
        m=self.index.search('球阀 2"QQ7ZCX','PRP','工艺')['drawings'][0]['marks'][0]
        self.assertIn('位置推定',m['kind']);self.assertEqual(m['fields'][0]['basis'],'图面位置')
        m=self.index.search('球阀 1.5英寸','PRP','工艺')['drawings'][0]['marks'][0]
        self.assertIn('源管段端点与图面位置',m['kind'])

    def test_no_owner_guesses_partial_tags_reversed_sizes_or_cross_sheet_leaks(self):
        for q in ('球阀 1/2"QQ7ZCX','球阀 8"','球阀 V-1234','球阀 BS2CS','球阀 6"×4"',
                  '球阀 1/0"','球阀 -0.5英寸','球阀 0.3英寸','球阀 截止阀 1/2"','球阀 2" 1/2"'):
            result=self.index.search(q,'PRP','')
            self.assertTrue(result['valveQuery'],q);self.assertEqual(result['drawings'],[],q)
        term=parse_query('球阀 0.5英寸')
        self.assertEqual(self.index.valve_query(term,'PRP','工艺','b')['total'],0)
        self.assertEqual(self.index.valve_query(term,'PRP','','b')['total'],1)
        self.assertFalse(self.index.search('球阀 0.5英寸','CEPD','')['drawings'])
        for q in ('阀门','球阀','球阀 检修说明','通往球阀平台的管线','SQ1','PSV-2508A','0.5英寸'):
            self.assertIsNone(parse_query(q))
