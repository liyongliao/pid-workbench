import unittest

from sheet_objects import index_drawing


def block(handle, x, y, width=10, height=4, name='ABAV3-C'):
    return dict(handle=handle, entity='INSERT', block=name, xy=[x,y],
                box=[x-width/2,y-height/2,x+width/2,y+height/2])


def label(handle, text, x, y):
    return dict(handle=handle, entity='TEXT', xy=[x,y], texts=[text])


class SheetObjectTests(unittest.TestCase):
    def test_prp_flag_uses_the_existing_reference_only_when_both_cad_handles_agree(self):
        import ezdxf
        doc = ezdxf.new()
        app = 'JB-AFLOW-TEST'
        doc.appids.new(app)
        name = 'FLAG2-IN-C'
        doc.blocks.new(name).add_line((0, 0), (2, 0))
        flag = doc.modelspace().add_blockref(name, (0, 0))
        field = doc.modelspace().add_text('DD-DWG-PRP-PR-2506')
        h, f = flag.dxf.handle, field.dxf.handle
        data = {'platform': 'PRP', 'items': [block(h, 0, 0, name=name), label(f, field.dxf.text, 0, 0)],
                'references': [{'handle': f}]}
        flag.set_xdata(app, [(1000, 'PFL'), (1005, f)])
        field.set_xdata(app, [(1000, 'XPF'), (1005, h)])
        result = index_drawing(data, doc)
        self.assertEqual(result['objects'][h]['referenceHandle'], f)
        self.assertEqual(result['objects'][h]['title'], field.dxf.text)
        self.assertNotIn(f, result['owners'])
        note = doc.modelspace().add_text('FROM COLLECTION HEADER')
        flag.set_xdata(app, [(1000, 'PFL'), (1005, f), (1005, note.dxf.handle)])
        self.assertNotIn('referenceHandle', index_drawing(data, doc)['objects'][h])
        note.set_xdata(app, [(1000, 'XNE'), (1005, h)])
        self.assertEqual(index_drawing(data, doc)['objects'][h]['referenceHandle'], f)
        for peers in [[(1005, h), (1005, '0')], [(1002, '{'), (1005, h), (1002, '}')], []]:
            field.set_xdata(app, [(1000, 'XPF'), *peers])
            self.assertNotIn('referenceHandle', index_drawing(data, doc)['objects'][h])
        field.set_xdata(app, [(1000, 'XPF'), (1005, h)])
        data['items'][1]['texts'] = ['DD-DWG-PRP-PR-9999']
        self.assertNotIn('referenceHandle', index_drawing(data, doc)['objects'][h])

    def test_neighbours_keep_distinct_ids_and_leave_ambiguous_labels_free(self):
        items = [block('A',0,0),block('B',12,0),label('1','4"BE8EJFI',0,6),
                 label('2','4"BE8EJFI',12,6),label('3','FB',6,-4),
                 label('4','10"-PF-15114-E5AZ',0,5),label('5','FB',0,-4)]
        idx = index_drawing(dict(items=items,references=[dict(handle='5')]))
        self.assertEqual(idx['owners'], {'1':'A','2':'B'})
        self.assertEqual(idx['ambiguous'], ['3'])
        self.assertEqual(idx['objects']['4']['kind'], '管线标注')

    def test_instrument_text_and_loop_belong_to_one_instance(self):
        items = [block('A',0,0,6,6,'IB01S'),label('F','PT',0,1),label('N','440',0,-1)]
        idx = index_drawing(dict(items=items))
        self.assertEqual(idx['objects']['A']['title'], 'PT-440')
        self.assertEqual(idx['owners'], {'F':'A','N':'A'})


    def test_legacy_instrument_draws_complementary_inserts_as_one_selection(self):
        import ezdxf
        doc = ezdxf.new()
        msp = doc.modelspace()
        for name in ('TAG_IN1', 'TAG_IN2', 'BUB_TB', 'BOX_TB'):
            doc.blocks.new(name).add_arc((0, 0), 1, 0, 90)

        def insert(name, x, angle=0, tag=''):
            entity = msp.add_blockref(name, (x, 0), dxfattribs={'rotation':angle,'xscale':-1})
            return dict(block(entity.dxf.handle, x, 0, name=name),tag=tag)

        tagged=insert('TAG_IN1',0,tag='LT-1303')
        bubble=insert('BUB_TB',0)
        frame=insert('BOX_TB',0)
        different=insert('BUB_TB',0,angle=90)
        neighbor=insert('BUB_TB',.01)
        rows=[tagged,bubble,frame,different,neighbor]
        index=index_drawing({'items':rows},doc)
        root=tagged['handle']
        self.assertEqual(index['owners'],{bubble['handle']:root,frame['handle']:root})
        self.assertEqual(index['objects'][root]['members'],[root,bubble['handle'],frame['handle']])
        self.assertNotIn(bubble['handle'],index['objects'])
        rows.append(insert('TAG_IN2',0,tag='PT-1303'))
        self.assertEqual(index_drawing({'items':rows},doc)['owners'],{})

    def test_exploded_balls_share_only_their_own_geometry(self):
        import ezdxf
        doc = ezdxf.new()
        msp = doc.modelspace()
        items = []

        def item(entity, **fields):
            h = entity.dxf.handle
            items.append(dict(handle=h, entity=entity.dxftype(), **fields))
            return h

        def ball(x, axis, complete=True, polyline=False):
            def world(p):
                point = x + p*axis
                return (point.real, point.imag)
            root = item(msp.add_circle(world(0), 1))
            members = []
            for sign in (-1,1):
                a,b = sign*2+1j, sign*2-1j
                if polyline:
                    points = [sign*.8944+.4472j,a,b,sign*.8944-.4472j]
                    members.append(item(msp.add_lwpolyline([world(p) for p in points])))
                    continue
                for p,q in [(a,b),(a,sign*.8944+.4472j),(b,sign*.8944-.4472j)]:
                    if not complete and p==a and q==b:
                        continue
                    members.append(item(msp.add_line(world(p),world(q))))
            return root,members

        a,first = ball(0, 1j)
        b,second = ball(8, complex(.6,.8), polyline=True)
        partial,_ = ball(16,1,False)
        pipe = item(msp.add_line((0,2),(0,16)))
        ix = index_drawing(dict(items=items),doc)
        for root,parts in ((a,first),(b,second)):
            self.assertEqual(ix['objects'][root]['title'],'球阀')
            self.assertEqual(set(ix['objects'][root]['members']), {root,*parts})
            self.assertTrue(all(ix['owners'][p]==root for p in parts))
        self.assertNotIn(partial,ix['objects'])
        self.assertNotIn(pipe,ix['owners'])

    def test_anonymous_instrument_frame_needs_a_contained_tag(self):
        import ezdxf
        doc = ezdxf.new()
        blockdef = doc.blocks.new('anonymous')
        blockdef.add_circle((0,0),3)
        blockdef.add_line((-3,0),(3,0))
        msp = doc.modelspace()
        items=[]
        for x in (0,20):
            ins=msp.add_blockref('anonymous',(x,0))
            items.append(block(ins.dxf.handle,x,0,6,6,'anonymous'))
        for value,y in [('HS',1),('440',-1)]:
            ent=msp.add_text(value,dxfattribs={'insert':(0,y)})
            items.append(label(ent.dxf.handle,value,0,y))
        ix = index_drawing(dict(items=items),doc)
        self.assertEqual(ix['objects'][items[0]['handle']]['title'],'HS-440')
        self.assertEqual(ix['objects'][items[1]['handle']]['kind'],'CAD 符号')

    def test_prp_typed_references_resolve_instrument_balloon_valve_and_original_text(self):
        import ezdxf
        doc=ezdxf.new()
        msp=doc.modelspace()
        entities={}
        items=[]
        app='JB-AFLOWIII-TEST'
        doc.appids.new(app)
        def insert(key,name,x):
            doc.blocks.new(name) if name not in doc.blocks else None
            e=msp.add_blockref(name,(x,0))
            entities[key]=e
            items.append(block(e.dxf.handle,x,0,name=name))
        def text(key,value,x):
            e=msp.add_text(value,dxfattribs={'insert':(x,1)})
            entities[key]=e
            items.append(label(e.dxf.handle,value,x,1))
        def link(key,role,*refs):
            entities[key].set_xdata(app,[(1000,role),*((1005,entities[r].dxf.handle) for r in refs)])
        insert('valve','ASDV22-C',0)
        insert('near','ABAV2-C',10)
        insert('bubble','IIN-C',20)
        insert('other','SDC-C',30)
        lead=msp.add_polyline2d([(0,0),(20,0)])
        entities['leader']=lead
        items.append(dict(handle=lead.dxf.handle,entity='POLYLINE'))
        text('function','SDV',20);text('loop','2501',20);text('suffix','A',21)
        text('spec','3/4"BS8EMI',0);text('state','FC',20)
        link('valve','ICV','bubble','leader','state')
        link('other','INS','bubble')
        link('bubble','ILB','other','valve','leader','function','loop','suffix')
        link('leader','ILL','bubble','valve')
        link('near','VLV','spec')
        for key,role,target in [('function','XIT','bubble'),('loop','XIL','bubble'),
                                ('suffix','XIS','bubble'),('spec','XVS','near'),('state','XVC','valve')]:
            link(key,role,target)
        idx=index_drawing(dict(items=items,platform='PRP'),doc)
        h=lambda k:entities[k].dxf.handle
        self.assertEqual(idx['objects'][h('valve')]['tag'],'SDV-2501A')
        for k in ('leader','bubble','function','loop','suffix','state'):
            self.assertEqual(idx['owners'][h(k)],h('valve'))
        self.assertEqual(idx['owners'][h('spec')],h('near'))
        self.assertNotIn(h('other'),idx['owners'])
        self.assertNotIn(h('bubble'),idx['objects'])

    def test_pipe_annotation_requires_a_connected_compatible_valve_and_an_actual_spec(self):
        import ezdxf
        doc=ezdxf.new();msp=doc.modelspace();app='JB-AFLOWIII-TEST';doc.appids.new(app)
        items=[]
        for x,name in [(0,'AGLV4-C'),(15,'ABAV2-C')]:
            doc.blocks.new(name)
            e=msp.add_blockref(name,(x,0));items.append(block(e.dxf.handle,x,0,name=name))
            e.set_xdata(app,[(1000,'VLV')])
        pipe=msp.add_lwpolyline([(5,0),(10,0)])
        pipe.set_xdata(app,[(1000,'PMA:UTLITYLINE')]);items.append(dict(handle=pipe.dxf.handle,entity='LWPOLYLINE'))
        for value,x in [('2"LB8ER',0),('2"BB8ER',0),('2"',15)]:
            e=msp.add_text(value,dxfattribs={'insert':(x,4)})
            e.set_xdata(app,[(1000,'XPI'),(1005,pipe.dxf.handle)])
            items.append(label(e.dxf.handle,value,x,4))
        idx=index_drawing(dict(items=items,platform='PRP'),doc,{'LB8ER':'截止阀','BB8ER':'球阀'})
        self.assertEqual(idx['owners'],{items[3]['handle']:items[0]['handle']})

    def test_offset_spec_requires_one_endpoint_and_one_printed_claim(self):
        import ezdxf
        doc=ezdxf.new()
        app='JB-AFLOWIII-OFFSET'
        doc.appids.new(app)
        doc.blocks.new('AGLV2-C')
        msp=doc.modelspace()
        body=msp.add_blockref('AGLV2-C',(0,0))
        body.set_xdata(app,[(1000,'VLV')])
        line=msp.add_line((5,0),(25,0))
        line.set_xdata(app,[(1000,'PMA:PROCESS')])
        items=[block(body.dxf.handle,0,0,name='AGLV2-C'),dict(handle=line.dxf.handle,entity='LINE')]
        def offset(text,x):
            from ezdxf.enums import TextEntityAlignment
            e=msp.add_text(text,dxfattribs={'height':2.5})
            e.set_placement((x,4),align=TextEntityAlignment.MIDDLE)
            e.set_xdata(app,[(1000,'XPI'),(1005,line.dxf.handle)])
            items.append(label(e.dxf.handle,text,x,4))
            return e.dxf.handle
        def read():
            return index_drawing(dict(items=items,platform='PRP'),doc,{'LS8EX':'截止阀'})
        near=offset('1 1/2"LS8EX',8)
        remote=offset('2"LS8EX',50)
        single=read()
        self.assertEqual(single['owners'].get(near),body.dxf.handle)
        self.assertEqual(single['objects'][remote]['kind'],'原图标注')
        competing=offset('3"LS8EX',8)
        double=read()
        for handle in (near,competing):
            self.assertNotIn(handle,double['owners'])
            self.assertEqual(double['candidates'][handle][0]['handle'],body.dxf.handle)

    def test_copied_balloon_uses_unique_enclosed_field_roles_but_respects_foreign_handles(self):
        import ezdxf
        doc=ezdxf.new(); msp=doc.modelspace()
        doc.appids.new('JB-AFLOWIII-TEST');doc.blocks.new('IIN-C')
        items=[]; handles=[]
        for x in (0,20,40):
            ins=msp.add_blockref('IIN-C',(x,0))
            ins.set_xdata('JB-AFLOWIII-TEST',[(1000,'INS')])
            handles.append(ins.dxf.handle)
            items.append(block(ins.dxf.handle,x,0,10,10,'IIN-C'))
        for x in (0,20):
            for role,value,y in [('XIT','PI',2),('XIL','2510',-2),('XIS','A',-2)]:
                e=msp.add_text(value,dxfattribs={'insert':(x,y)})
                owner='0' if x==0 or role!='XIL' else handles[2]
                e.set_xdata('JB-AFLOWIII-TEST',[(1000,role),(1005,owner)])
                items.append(label(e.dxf.handle,value,x,y))
        idx=index_drawing(dict(items=items,platform='PRP'),doc)
        self.assertEqual(idx['objects'][handles[0]]['tag'],'PI-2510A')
        self.assertNotIn('tag',idx['objects'][handles[1]])

    def test_dangling_source_pipe_retains_standalone_annotation_and_possible_valves(self):
        import ezdxf
        doc=ezdxf.new();msp=doc.modelspace();doc.blocks.new('ABAV2-C')
        app='JB-AFLOWIII-TEST';doc.appids.new(app)
        items=[]
        valves=[]
        for x,y in [(0,0),(0,15),(40,0)]:
            e=msp.add_blockref('ABAV2-C',(x,y));e.set_xdata(app,[(1000,'VLV')])
            valves.append(e.dxf.handle);items.append(block(e.dxf.handle,x,y,name='ABAV2-C'))
        marks=[]
        for x in [0,40]:
            e=msp.add_text('2"BB8ERRI',dxfattribs={'insert':(x,6)})
            e.set_xdata(app,[(1000,'XPI'),(1005,'0')]);marks.append(e.dxf.handle)
            items.append(label(e.dxf.handle,'2"BB8ERRI',x,6))
        ix=index_drawing(dict(items=items,platform='PRP'),doc,{'BB8ERRI':'球阀'})
        for h in marks:
            self.assertNotIn(h,ix['owners'])
            self.assertEqual(ix['objects'][h]['kind'],'原图标注')
        self.assertEqual([v['handle'] for v in ix['candidates'][marks[0]]],valves[:2])
        self.assertEqual([v['handle'] for v in ix['candidates'][marks[1]]],valves[-1:])
        self.assertTrue(all(ix['objects'][v]['labels']==[] for v in valves))
