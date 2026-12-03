import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ezdxf
from drawing_marks import drawing_marks, matches, query_key, load_marks
from management import write_json
from prp_annotations import legend_notes, review_annotations
from sheet_objects import index_drawing, load_index


class OriginalAnnotations(unittest.TestCase):
    def test_a_reciprocal_equipment_tag_can_look_identical_to_a_drawing_number(self):
        from autoflow_objects import equipment_references
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp);doc=ezdxf.new();doc.appids.new('JB-AFLOWIII-A')
            doc.blocks.new('PLR-C').add_circle((0,0),2)
            body=doc.modelspace().add_blockref('PLR-C',(0,0))
            code='PRP-PR-1540'
            label=doc.modelspace().add_text(code)
            other=doc.modelspace().add_text(code)
            h,k,ref=body.dxf.handle,label.dxf.handle,other.dxf.handle
            body.set_xdata('JB-AFLOWIII-A',[(1000,'EQU'),(1005,k)])
            label.set_xdata('JB-AFLOWIII-A',[(1000,'XEQ'),(1005,h)])
            doc.saveas(base/'source.dxf');record=dict(platform='PRP',dxf='source.dxf')
            self.assertEqual(equipment_references(base,record,[(k,code),(ref,code)]),{k})
            items=[dict(entity='INSERT',handle=h,block='PLR-C',box=[-2,-2,2,2])]
            items.extend(dict(entity='TEXT',handle=id,texts=[code],xy=[1,3]) for id in [k,ref])
            ix=index_drawing(dict(platform='PRP',items=items,references=[dict(handle=k),dict(handle=ref)]),doc)
            self.assertEqual(ix['owners'],{k:h})
            self.assertEqual(ix['objects'][h]['tag'],code)
            body.set_xdata('JB-AFLOWIII-A',[(1000,'EQU')]);doc.saveas(base/'source.dxf')
            self.assertFalse(equipment_references(base,record,[(k,code),(ref,code)]))

    def test_alternate_source_fields_require_a_unique_reciprocal_body_and_matching_layout(self):
        from autoflow_objects import apply_links
        items={
            'V':dict(entity='INSERT',box=[0,0,10,10]),'I':dict(entity='INSERT',box=[20,0,30,10]),
            'P':dict(entity='INSERT',box=[40,0,50,10]),'E':dict(entity='INSERT',box=[60,0,70,10]),
        }
        rows=[('A','XVT','PSV','V',(-7,6)),('B','XSP','2508A','V',(-8,3)),
              ('C','XIT','LI','I',(25,8)),('D','XIP','3607','I',(25,2)),
              ('F','XSS','1/2"BS2CSI','P',(42,12)),('G','XEQ','RPR-F-3704B','E',(63,11))]
        meta={}
        for body,role in zip(items,('IRA','INS','VLV','EQV')):
            meta[body]=(role,{h for h,_,_,b,_ in rows if b==body},'JB-AFLOWIII-A')
        for handle,role,text,parent,xy in rows:
            items[handle]=dict(entity='TEXT',texts=[text],xy=xy,layer='AS_LAB')
            meta[handle]=(role,{parent},'JB-AFLOWIII-A')
        def index():
            objects={body:dict(kind=kind,title=title,members=[body],labels=[]) for body,kind,title in [
                ('V','阀门','安全阀'),('I','仪表','仪表'),('P','阀门','球阀')]}
            owners={}
            apply_links(meta,items,objects,owners,set())
            return objects,owners
        obj,own=index()
        self.assertEqual(own,{h:b for h,_,_,b,_ in rows})
        self.assertEqual([obj[h]['tag'] for h in ('V','I','E')],['PSV-2508A','LI-3607','RPR-F-3704B'])
        self.assertEqual(obj['P']['labels'][0]['role'],'spec')
        # Other tagged instruments use the same native role to place a literal "S".
        items['B']['texts']=['S'];items['D']['xy']=(85,2);meta['E'][1].clear()
        meta['F']=('XSS',{'P'},'JB-AFLOWIII-OTHER')
        obj,own=index()
        self.assertNotIn('tag',obj['V']);self.assertNotIn('tag',obj['I'])
        self.assertNotIn('F',own);self.assertNotIn('G',own)
        self.assertEqual(obj['V']['labels'][1]['text'],'S')

    def test_review_keeps_source_handles_separate_from_candidate_and_owner(self):
        texts={'A':'3"FA5NFWE','B':'FC','C':'ＳＣ２','D':'FB','E':'2501','F':'','G':'SP'}
        items=[dict(handle=h,entity='MTEXT',texts=[t]) for h,t in texts.items()]
        items.append(dict(handle='H',entity='INSERT',texts=['SC1']))
        index=dict(owners={'D':'G'},ambiguous=['B','F'],candidates={'A':[{'handle':'V1'},{'handle':'V2'}]},
                   objects={'A':dict(kind='原图标注'), 'G':dict(kind='原图标注',sourceRole='XVT',evidence='源字段')})
        self.assertEqual(review_annotations(items,index),[
            dict(handle='A',text='3"FA5NFWE',role='',reason='2 处位置候选'),
            dict(handle='B',text='FC',role='',reason='归属有歧义'),
            dict(handle='C',text='ＳＣ２',role='',reason='缺少所属记录'),
            dict(handle='G',text='SP',role='XVT',reason='源字段')])

    def test_sc_field_links_to_verified_circle_only_with_reciprocal_source_references(self):
        doc=ezdxf.new();doc.blocks.new('PORT');app='JB-AFLOWIII-A';doc.appids.new(app)
        definition=doc.blocks.new('SC-C');circle=definition.add_circle((0,0),4.2)
        for port in ((4.2,0),(-4.2,0),(0,4.2),(0,-4.2)):definition.add_blockref('PORT',port)
        body=doc.modelspace().add_blockref('SC-C',(0,0));text=doc.modelspace().add_text('SC2')
        h,mark=body.dxf.handle,text.dxf.handle
        rows=[dict(handle=h,entity='INSERT',block='SC-C',box=[-4.2,-4.2,4.2,4.2]),
              dict(handle=mark,entity='TEXT',xy=[0,0],texts=['SC2'])]
        def index():return index_drawing(dict(platform='PRP',items=rows),doc)
        text.set_xdata(app,[(1000,'XVT'),(1005,h)])
        body.set_xdata(app,[(1000,'VLV')]);self.assertNotIn(mark,index()['owners'])
        body.set_xdata(app,[(1000,'VLV'),(1005,mark)])
        result=index()
        self.assertEqual(result['owners'][mark],h)
        self.assertEqual(result['objects'][h]['kind'],'CAD 符号')
        self.assertEqual(result['objects'][h]['labels'][0]['text'],'SC2')
        circle.dxf.radius=3;self.assertNotIn(mark,index()['owners'])

    def test_three_way_valve_requires_the_third_body_port_and_matching_native_role(self):
        doc=ezdxf.new();doc.blocks.new('PORT');app='JB-AFLOWIII-A';doc.appids.new(app);b=doc.blocks.new('CTWV-C')
        for p in ((-3.5,0),(3.5,0),(0,-3.5)):port=b.add_blockref('PORT',p)
        for a,z in [((-3.5,-2),(-3.5,2)),((-3.5,-2),(3.5,2)),((-3.5,2),(3.5,-2)),
                    ((3.5,-2),(3.5,2)),((-2,-3.5),(2,-3.5)),((-2,-3.5),(0,0)),((2,-3.5),(0,0))]:
            b.add_line(a,z)
        body=doc.modelspace().add_blockref(b.name,(0,0));h=body.dxf.handle
        rows=[dict(handle=h,entity='INSERT',block=b.name,box=[-3.5,-3.5,3.5,3.5])]
        def title():return index_drawing(dict(platform='PRP',items=rows),doc)['objects'][h]['title']
        body.set_xdata(app,[(1000,'ISO')]);self.assertNotEqual(title(),'三通阀')
        body.set_xdata(app,[(1000,'VL3')]);self.assertEqual(title(),'三通阀')
        b.delete_entity(port);self.assertNotEqual(title(),'三通阀')

    def test_compound_units_hold_and_ownerless_source_fields_keep_original_handles(self):
        doc=ezdxf.new();doc.appids.new('JB-AFLOWIII-A')
        original=['SIZE: 1"X2" SP: 1380 kPaG (FIRE)','SP: 38°C','SP: HOLD1','4"x3"','LO FB','150lb']
        rows=[]
        for number,raw in enumerate(original):
            e=doc.modelspace().add_text(raw,dxfattribs=dict(insert=(0,number*5)))
            if number>=3:e.set_xdata('JB-AFLOWIII-A',[(1000,'XVC' if number==4 else 'XVS'),(1005,'0')])
            rows.append(dict(handle=e.dxf.handle,entity='TEXT',xy=[0,number*5],texts=[raw]))
        data=dict(platform='PRP',items=rows)
        ix=index_drawing(data,doc);marks=drawing_marks(data,ix)
        self.assertEqual(ix['owners'],{})
        for i,term in ((0,'1380 kPaG'),(0,'FIRE'),(1,'38°C'),(2,'HOLD1'),(3,'4"x3"'),(4,'FB'),(4,'LO FB'),(5,'150lb')):
            hits=matches(marks,query_key(term),term)
            self.assertTrue(any(h['handle']==rows[i]['handle'] and h['text']==original[i] for h in hits),(term,hits))

    def test_wrapped_source_note_requires_one_aligned_continuation(self):
        doc=ezdxf.new();rows=[]
        for h,(x,y),raw in [('1',(0,10),'1. THE DETAIL END TYPE OF VALVES REFER TO SPECIFICATION'),
                             ('2',(2,7),'FOR PIPING MATERIAL.'),('3',(100,7),'FOR PIPING MATERIAL.')]:
            e=doc.modelspace().add_text(raw,dxfattribs=dict(insert=(x,y),height=2))
            rows.append(dict(handle=e.dxf.handle,entity='TEXT',xy=[x,y],texts=[raw],layer='notes'))
        self.assertEqual(legend_notes(rows,doc)[0]['handles'],[r['handle'] for r in rows[:2]])
        self.assertEqual(legend_notes([rows[0],rows[2]],doc),[])

    def test_refreshing_verified_whole_code_mapping_invalidates_object_and_mark_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);base=root/'library';rec=dict(id='sample',platform='PRP',dxf='source.dxf')
            base.mkdir();ezdxf.new().saveas(base/'source.dxf')
            data=dict(platform='PRP',items=[])
            write_json(base/'output/sample/drawing.json',data)
            catalog=root/'legends/catalog.json'
            def change(kind):
                entry=dict(types=[kind],typeExample=dict(handle='a',drawing='d1'))
                write_json(catalog,dict(platforms={'PRP':{'compact':{'BF2CJRZI':entry}}}))
            change('截止阀');old=load_index(data,base,rec,root,'one')
            load_marks(base,rec,root,'one')
            change('球阀')
            with patch('drawing_marks.drawing_marks',wraps=drawing_marks) as build:
                load_marks(base,rec,root,'one')
            self.assertEqual(build.call_count,1)
            self.assertNotEqual(old['legendKey'],load_index(data,base,rec,root,'one')['legendKey'])


class SourceBodyShapes(unittest.TestCase):
    def test_same_named_block_and_ports_need_the_actual_triangular_body_and_native_role(self):
        from autoflow_objects import additional_valve
        doc=ezdxf.new();doc.blocks.new('PORT');doc.appids.new('JB-AFLOWIII-A')
        b=doc.blocks.new('BSTW-C')
        for p in ((1,0),(-1,0),(0,-1)):b.add_blockref('PORT',p)
        self.assertIsNone(additional_valve(b))
        edges=[((1,-.5),(-1,.5)),((-1,.5),(-1,-.5)),((-1,-.5),(1,.5)),((1,.5),(1,-.5)),
               ((-.5,-1),(.5,-1)),((.5,-1),(0,0)),((0,0),(-.5,-1))]
        for a,end in edges:b.add_line(a,end)
        self.assertEqual(additional_valve(b)[0],'三通阀')
        items=[]
        for x,role in ((0,'VLV'),(10,'IC3')):
            ins=doc.modelspace().add_blockref('BSTW-C',(x,0))
            ins.set_xdata('JB-AFLOWIII-A',[(1000,role)])
            items.append(dict(handle=ins.dxf.handle,block='BSTW-C',entity='INSERT',box=[x-1,-1,x+1,1]))
        index=index_drawing(dict(platform='PRP',items=items),doc)
        self.assertEqual(index['objects'][items[0]['handle']]['title'],'三通阀')
        self.assertNotEqual(index['objects'][items[1]['handle']]['kind'],'阀门')

    def test_original_flanged_gates_do_not_claim_nearby_unowned_sizes(self):
        doc=ezdxf.new();block=doc.blocks.new('VAVLE G F')
        for x in [0,10]:block.add_lwpolyline([(x,2),(x,-2)])
        body=block.add_lwpolyline([(1,-2),(9,2),(9,-2),(1,2)],close=True)
        ins=doc.modelspace().add_blockref(block.name,(0,0))
        h=ins.dxf.handle;items=[dict(handle=h,entity='INSERT',block=block.name,box=[0,-2,10,2]),
                               dict(handle='AA1',entity='TEXT',texts=['1 13/16"'],xy=[5,3])]
        self.assertEqual(index_drawing(dict(platform='PRP',items=items),doc)['objects'][h]['title'],'闸阀')
        self.assertNotIn('AA1',index_drawing(dict(platform='PRP',items=items),doc)['owners'])
        body.closed=False
        self.assertNotEqual(index_drawing(dict(platform='PRP',items=items),doc)['objects'][h]['kind'],'阀门')

    def test_two_size_labels_follow_only_the_original_reducer_handles(self):
        doc=ezdxf.new();doc.blocks.new('PORT');doc.appids.new('JB-AFLOWIII-A');b=doc.blocks.new('CONR-C')
        for x in (2,-2):b.add_blockref('PORT',(x,0))
        for a,end in [((-2,2),(2,1)),((2,1),(2,-1)),((-2,2),(-2,-2)),((-2,-2),(2,-1))]:b.add_line(a,end)
        ins=doc.modelspace().add_blockref(b.name,(0,0));mark=doc.modelspace().add_text('10"x8"')
        h=ins.dxf.handle;l=mark.dxf.handle
        ins.set_xdata('JB-AFLOWIII-A',[(1000,'RDC'),(1005,l)])
        mark.set_xdata('JB-AFLOWIII-A',[(1000,'XRI'),(1005,h)])
        rows=[dict(handle=h,entity='INSERT',block=b.name,box=[-2,-2,2,2]),
              dict(handle=l,entity='TEXT',texts=['10"x8"'],xy=[0,4])]
        ix=index_drawing(dict(platform='PRP',items=rows),doc)
        self.assertEqual(ix['objects'][h]['title'],'同心异径管')
        self.assertEqual(ix['owners'][l],h)
        ins.set_xdata('JB-AFLOWIII-A',[(1000,'RDC')])
        self.assertNotIn(l,index_drawing(dict(platform='PRP',items=rows),doc)['owners'])
