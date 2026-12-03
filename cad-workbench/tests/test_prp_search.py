import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import support
from drawing_marks import drawing_marks, matches, printed_fields, query_key
from management import write_json
from references import resolve_explicit_source, source_number
from search_index import SearchIndex


class DrawingSearchTests(unittest.TestCase):
    def test_qualified_source_equipment_tags_keep_their_printed_prefix(self):
        data=dict(items=[])
        index=dict(owners={},objects={h:dict(kind='设备',tag=tag,title=tag,labels=[])
                   for h,tag in [('E1','RPR-F-3704B'),('E2','PRP-P-3610B')]})
        drawing=dict(self.drawing,equipment=[dict(handle='E2',tag='PRP-P-3610B',name='设备')])
        rows=drawing_marks(data,index)
        search=SearchIndex([drawing],lambda _:rows)
        self.assertEqual(len(search.equipment_for(drawing)),2)
        for term,ids in [('PRP-P-3610B',['E2']),('P-3610B',['E2']),('RPR-F-3704B',['E1']),('F-3704B',['E1']),('PRP-F-3704B',[])]:
            result=search.search(term,'PRP','')
            self.assertEqual([r['handle'] for r in result['equipment']],ids,term)
            self.assertEqual([m['handle'] for r in result['drawings'] for m in r.get('marks',[])],ids,term)

    def setUp(self):
        self.drawing = dict(id='d080', title='入口过滤器', code='PRP-PR-2501', platform='PRP',
                            entityCount=9, equipment=[])
        data = dict(items=[
            dict(handle=h, entity='TEXT', texts=[t])
            for h,t in [('10','1/2"BS2CSI'),('11','12"BS2CSI'),('12','1/2"BS2CSI'),('13','FB'),('14','2"LA1CR'),('15','2"LA1CRJ')]
        ])
        idx = dict(owners={'10':'A','13':'A'}, objects={
            'A':dict(kind='阀门', title='控制阀', tag='SDV-2501A', labels=[
                dict(text='1/2"BS2CSI',handle='10',role='spec'),dict(text='FB',handle='13',role='note')])})
        data['items'].append(dict(entity='TEXT',handle='E',texts=['TO SDV-2501A'],tag='SDV-2501A'))
        self.rows=drawing_marks(data,idx)
        self.search=SearchIndex([self.drawing],lambda _:self.rows)

    def test_fraction_and_repeated_occurrences_locate_printed_text(self):
        hits=self.search.search('1/2″BS2CSI','PRP','')['drawings'][0]['marks']
        self.assertEqual([(r['handle'],r['kind']) for r in hits],[('10','阀门'),('12','原图标注')])
        for text,count in [('1/2"',2),('12"',1),('BS2CSI',3),('FB',1)]:
            self.assertEqual(len(matches(self.rows,query_key(text),text)),count)

    def test_component_names_link_to_bodies_and_preserve_existing_text_results(self):
        second=dict(self.drawing,id='second',title='球阀说明',team='机械')
        third=dict(self.drawing,id='ce',platform='CEPD')
        rows={'d080':[dict(handle='AA',title='球阀',tag='V-1234'),dict(handle='AB',title='阀门'),
                      dict(handle='AC',title='爆破片',kind='保护元件')],'second':[]}
        fittings={'d080':[dict(handle='AD',title='法兰'),dict(handle='AE',title='盲法兰')],'second':[]}
        search=SearchIndex([self.drawing,second,third],valves=rows.__getitem__,fittings=fittings.__getitem__)
        def hits(term,platform='PRP',team=''):
            return [m['handle'] for d in search.search(term,platform,team)['drawings'] for m in d.get('marks',[])]
        self.assertEqual(hits('球阀'),['AA'])
        self.assertEqual(hits('阀门'),['AA','AB'])
        self.assertEqual(hits('管件'),['AD','AE'])
        self.assertEqual(hits('法兰'),['AD'])
        self.assertEqual(hits('保护元件'),['AC'])
        self.assertEqual(hits('阀门','CEPD'),[])
        self.assertEqual(hits('球阀',team='机械'),[])
        result=search.search('球阀','PRP','')['drawings']
        self.assertEqual([d['id'] for d in result],['d080','second'])
        self.assertEqual(result[0]['marks'][0]['text'],'球阀 · V-1234')

    def test_literal_engineering_field_preserves_complete_text_handle_and_unit(self):
        with TemporaryDirectory() as folder:
            base=Path(folder)
            values=('FC','fc','FC FB','LO  FB','2"X1"','1"X2"','SP: 10kPa','SP: 10kPaG','S','S')
            items=[dict(entity='MTEXT' if i==1 else 'TEXT',handle=str(i),texts=[v]) for i,v in enumerate(values)]
            items.append(dict(entity='INSERT',handle='A1',block='S',texts=['FC']))
            write_json(base/'output/d080/drawing.json',dict(items=items))
            index=SearchIndex([self.drawing],printed=lambda _:printed_fields(base,self.drawing,base,''))
            for term,handles in [('FC',['0','1']),('LO FB',['3']),('2"x1"',['4']),('SP: 10kPa',['6']),('S',['8','9'])]:
                result=index.printed_mark(term,'PRP','')
                self.assertEqual([m['handle'] for m in result['drawings'][0]['marks']],handles)
                self.assertFalse(result['equipment'])
            self.assertEqual(index.printed_mark('FC','PRP','')['drawings'][0]['marks'][1],
                             dict(text='fc',handle='1',entity='MTEXT',kind='CAD 原文'))
            self.assertFalse(index.printed_mark('F*','PRP','')['drawings'])
            self.assertFalse(index.printed_mark('S','CEPD','')['drawings'])

    def test_directory_matches_engineering_keyboard_variants_by_dimension(self):
        indexed=self.rows+[
            ('11/2BG1','1 1/2"BG1','AC','阀门','AA',False),
            ('11/2BG1','11/2"BG1','AD','阀门','AB',False),
            ('2X1','2"X1"','AE','原图标注',None,False)]
        sheet=dict(self.drawing,equipment=[dict(tag='T-1221',handle='F',name='容器')])
        search=SearchIndex([sheet],lambda _:indexed)
        for aliases,want in [(('½″','１／２＂','1/2英寸','1 / 2 inches'),['10','12']),
                             (('１／２＂ＢＳ２ＣＳＩ','½″BS2CSI'),['10','12']),
                             (('1½″','1-1/2 in','１ １／２ 吋'),['AA']),
                             (('11/2"','１１／２英寸'),['AB']),
                             (('2″ × 1″','２＂Ｘ１＂'),['AE'])]:
            for query in aliases:
                with self.subTest(query=query):
                    response=search.search(query,'PRP','')
                    hits=[m['handle'] for d in response['drawings'] for m in d['marks']]
                    self.assertCountEqual(hits,want)
                    self.assertEqual(response['equipmentTotal'],0)
        self.assertEqual(search.search('ＰＲＰ－ＳＤＶ－２５０１Ａ','PRP',''),
                         search.search('PRP-SDV-2501A','PRP',''))
        self.assertEqual(search.search('″','PRP','')['total'],0)
        self.assertEqual(search.search('','PRP','')['total'],1)

    def test_published_spec_prefix_does_not_include_longer_spec(self):
        for term in ('LA1CR','2"LA1CR'):
            result=self.search.search(term,'PRP','')['drawings']
            self.assertEqual([h['handle'] for r in result for h in r['marks']],['14'])

    def test_equipment_indexes_physical_tag_once_and_excludes_specs(self):
        result=self.search.search('PRP-SDV-2501A','PRP','工艺')
        self.assertEqual([r['handle'] for r in result['equipment']],['A'])
        self.assertEqual(result['drawings'][0]['marks'][0]['handle'],'A')
        row=dict(self.drawing,equipment=[dict(tag='PRP-SDV-2501A',handle='A',name='开关阀')])
        self.assertEqual(self.search.equipment_for(row),row['equipment'])
        self.assertEqual(len(self.search.equipment_for(self.drawing)),1)
        mentioned=dict(self.drawing,equipment=[dict(handle='B',tag='PRP-V-2510A',name='容器',search='附近 SDV-2501A')])
        search=SearchIndex([mentioned],lambda _:self.rows)
        self.assertEqual([e['handle'] for e in search.search('SDV-2501A','PRP','')['equipment']],['A'])
        self.assertFalse(self.search.search('BS2CSI','PRP','电气')['drawings'])

    def test_mentions_and_physical_valves_remain_distinct(self):
        drawing=dict(self.drawing,equipment=[dict(handle='E',tag='SDV-2501A',name='关断阀')])
        search=SearchIndex([drawing],lambda _:self.rows)
        for term in ('SDV-2501A','PRP-SDV-2501A'):
            result=search.search(term,'PRP','')
            self.assertEqual([(e['handle'],e['occurrence']) for e in result['equipment']],[('A','图符'),('E','文字引用')])
            self.assertEqual([m['handle'] for m in result['drawings'][0]['marks']],['A'])

    def test_sample_connection_family_keeps_unowned_text_and_exact_source_spelling(self):
        data=dict(platform='PRP',items=[dict(handle=str(i),entity='TEXT',texts=[v])
                  for i,v in enumerate(('SC1','SC2','PSC1','SC10','SC-1','SC2'))])
        idx=dict(owners={'1':'A'},objects={'A':dict(kind='CAD 符号',title='未判型符号',labels=[
            dict(text='SC2',handle='1',role='note',sourceRole='XVT')])})
        rows=drawing_marks(data,idx)
        search=SearchIndex([self.drawing],lambda _:rows)
        for term,handles in [('SC',['0','1','5']),('SC1',['0']),('SC2',['1','5'])]:
            hits=search.search(term,'PRP','')['drawings'][0]['marks']
            self.assertCountEqual([h['handle'] for h in hits],handles)
        self.assertEqual(query_key('SC-1'),'')
        self.assertFalse(drawing_marks(dict(data,platform='CEPD'),{'objects':{},'owners':{}}))
        self.assertEqual(idx['owners'],{'1':'A'})

    def test_explicit_stage_and_self_reference(self):
        numbers={d:source_number(dict(source=source)) for d,source in [
            ('d080','PRP/DD-DWG-PRP-PR-2501 P&ID.dwg'),('d113','PRP/MD(DD)-DWG-PRP-PR-2501 [ORIGINAL].dwg')]}
        source=dict(code='DD-DWG-PRP-PR-2501',targets=['d113','d080'],selfReference=False)
        resolve_explicit_source(source,'d081',numbers)
        self.assertEqual(source['targets'],['d080'])
        source.update(targets=['d113'],selfReference=True)
        resolve_explicit_source(source,'d080',numbers)
        self.assertEqual(source['targets'],[])
        source.update(code='PRP-PR-2501',targets=['d080','d113'],selfReference=False)
        resolve_explicit_source(source,'d081',numbers)
        self.assertEqual(source['targets'],['d080','d113'])
