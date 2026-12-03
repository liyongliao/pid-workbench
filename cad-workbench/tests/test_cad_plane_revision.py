import copy
import unittest

import ezdxf
from ezdxf.enums import TextEntityAlignment
from ezdxf.math import Matrix44
from cad_plane_revision import planar_texts,update_coordinates


class PublishedTextCoordinateTests(unittest.TestCase):
    def setUp(self):
        doc=ezdxf.new()
        m=doc.modelspace()
        e=m.add_text('2"BA1CRRGI',dxfattribs={'extrusion':(-1.224646799e-16,0,-1)})
        e.set_placement((-20,10),align=TextEntityAlignment.MIDDLE)
        e.dxf.insert=(-24,10)
        self.h=e.dxf.handle
        m.add_text('source normal')
        m.add_text('spatial note',dxfattribs={'extrusion':(.2,0,-1)})
        self.entities=planar_texts(doc)
        self.matrix=Matrix44.scale(2,-2,1)
        self.data={'items':[dict(entity='TEXT',handle=self.h,xy=[-20,10],position=[-40,-20],texts=['2"BA1CRRGI']),
                            dict(entity='LINE',handle='other',xy=[0,0],position=[0,0])],
                   'texts':[dict(handle=self.h,xy=[-20,10],text='2"BA1CRRGI')],'references':[]}

    def test_world_alignment_and_repeat_are_source_faithful(self):
        self.assertEqual(list(self.entities),[self.h])
        original=copy.deepcopy(self.data)
        proof=update_coordinates(self.data,self.entities,self.matrix)
        self.assertEqual(proof[self.h]['to'],[20,10])
        self.assertEqual(self.data['items'][0]['position'],[40,-20])
        self.assertEqual(self.data['texts'][0]['xy'],[20,10])
        self.assertEqual(self.data['items'][1],original['items'][1])
        self.assertEqual(update_coordinates(self.data,self.entities,self.matrix),{})

    def test_independent_geometry_and_cross_reference_are_never_rewritten(self):
        for update in ('source','frame','reference'):
            data=copy.deepcopy(self.data)
            if update=='source':data['items'][0]['xy'][0]=100
            if update=='frame':data['items'][0]['position'][0]=100
            if update=='reference':data['references'].append({'handle':self.h})
            with self.subTest(update=update),self.assertRaises(ValueError):
                update_coordinates(data,self.entities,self.matrix)
