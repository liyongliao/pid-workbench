import unittest

import support
from autoflow_objects import apply_links
from drawing_marks import drawing_marks, matches, query_key
from prp_annotations import field_role, parameter_key, review_annotations
from search_index import SearchIndex
from sheet_objects import index_drawing


class InstrumentParameters(unittest.TestCase):
    def test_query_preserves_field_sign_unit_and_empty_value(self):
        cases={'H: -40°C':'H:-40°C','HH： 1050 kPa(G)':'HH:1050KPAG',
               'L: HOLD 04':'L:HOLD04','OFF:':'OFF:','REF: +12mm':'REF:+12MM',
               r'H: 55\M+5A1E3C':'H:55°C','ON: 300mm':'ON:300MM'}
        for raw,key in cases.items():
            self.assertEqual(parameter_key(raw),key)
            self.assertEqual(query_key(raw),key)
        for raw in ('TO HH: 15mm','HH: 15mm approx','ON: ACTIVE','LO: 0mm','BHH: 20kPa'):
            self.assertFalse(parameter_key(raw))
        self.assertIsNone(field_role('L'))

    def test_independent_fields_do_not_enter_the_valve_review_or_equipment_inventory(self):
        texts=['H: 40°C','H: -40°C','HH: 40°C','L: 40kPa(G)','L: 40kPa','H:','HH:',r'H: 55\M+5A1E3C']
        items=[dict(handle=str(i),entity='TEXT',xy=[i,0],texts=[text]) for i,text in enumerate(texts)]
        data=dict(platform='PRP',items=items)
        idx=index_drawing(data);idx['ambiguous'].append('7')
        self.assertTrue(all(o['kind']=='仪表参数标注' for o in idx['objects'].values()))
        self.assertEqual(review_annotations(items,idx),[])
        search=SearchIndex([dict(id='d080',code='PRP-080',platform='PRP',title='H',entityCount=8,equipment=[])],
                           lambda _:drawing_marks(data,idx))
        for term,handles in [('H:', ['5']),('HH:',['6']),('H:40°C',['0']),('40°C',['0','2']),
                             ('-40℃',['1']),('H: 55°C',['7']),('L:40kPaG',['3']),('40kPa',['4'])]:
            result=search.search(term,'PRP','')
            self.assertEqual(sorted(m['handle'] for d in result['drawings'] for m in d['marks']),handles)
            self.assertEqual(result['equipmentTotal'],0)
        self.assertFalse(search.search('H: +40°C','PRP','')['drawings'])
        self.assertFalse(search.search('HH: 1050unknown','PRP','')['drawings'])

    def test_global_search_retains_other_platforms_published_fields(self):
        sheet=dict(id='d020',code='CEPD-PR-020',platform='CEPD',title='工艺图',entityCount=1,
                   equipment=[],search='LL: 600kPaG')
        index=SearchIndex([sheet],lambda _:[])
        self.assertEqual([r['id'] for r in index.search('LL:600kPaG','','')['drawings']],['d020'])

    def test_note_field_needs_one_reciprocal_instrument_from_the_same_application(self):
        items={'I':dict(entity='INSERT'),'V':dict(entity='INSERT')}
        fields={'A':('XIA','HH:1050kPaG'),'B':('XNE','L:300mm'),'C':('XNE','HOLD 4'),
                'D':('XNE','H:50kPa'),'E':('XNE','H:60kPa'),'F':('XIA','OFF: 30mm')}
        items.update({h:dict(entity='TEXT',texts=[text]) for h,(_,text) in fields.items()})
        meta={'I':('INS',{'A','B','C','D','F'},'APP'),'V':('VLV',{'E','F'},'APP')}
        meta.update({h:(role,{'V' if h=='E' else 'I'},'OTHER' if h=='D' else 'APP') for h,(role,_) in fields.items()})
        meta['F'][1].add('V')
        objects={'I':dict(kind='仪表',title='仪表',members=['I'],labels=[]),'V':dict(kind='阀门',title='球阀',members=['V'],labels=[])}
        owners={};ambiguous=set();apply_links(meta,items,objects,owners,ambiguous)
        self.assertEqual(owners,{'A':'I','B':'I'})
        self.assertIn('F',ambiguous)
        self.assertTrue(all(l['association']=='CAD 双向句柄' and l['role']=='instrumentParameter' for l in objects['I']['labels']))
